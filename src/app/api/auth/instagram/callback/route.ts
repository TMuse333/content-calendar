/**
 * Instagram OAuth Callback
 *
 * Handles the redirect from Facebook OAuth:
 * 1. Exchanges code for short-lived token
 * 2. Exchanges for long-lived token (60 days)
 * 3. Gets Instagram Business Account ID
 * 4. Stores credentials in the account document
 */

import { NextRequest, NextResponse, after } from "next/server";
import { captureBaseline, type BaselineDb } from "@/lib/baseline/capture";
import { pushConnection } from "@/lib/platforms/publish-connections";

// Leave room for the post-redirect baseline capture.
export const maxDuration = 60;
import { MongoClient } from "mongodb";
import { verifyOAuthState, clearNonceCookie } from "@/lib/security/oauth-state";

interface FacebookTokenResponse {
  access_token: string;
  token_type: string;
  expires_in?: number;
  error?: {
    message: string;
    type: string;
    code: number;
  };
}

interface InstagramAccount {
  id: string;
  username?: string;
}

interface FacebookPage {
  id: string;
  name: string;
  instagram_business_account?: InstagramAccount;
  access_token: string;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");
  const errorDescription = searchParams.get("error_description");

  // Decode state first to get source for error redirects
  let accountId: string;
  let targetUsername: string | undefined;
  let source: string | undefined;

  const stateSecret = process.env.INSTAGRAM_APP_SECRET;
  const verified = stateSecret ? verifyOAuthState(state, stateSecret, request) : null;
  if (!verified) {
    return NextResponse.redirect(
      new URL("/connected?status=error&message=" + encodeURIComponent("This connection link expired or was started in another browser. Please start again."), request.nextUrl.origin)
    );
  }
  accountId = verified.accountId;
  targetUsername = verified.targetUsername ?? undefined;
  source = verified.source ?? undefined;

  // Helper for error redirects
  const errorRedirect = (msg: string) => {
    let path: string;
    if (source === "onboard") {
      path = `/onboard/${accountId}?error=${encodeURIComponent(msg)}`;
    } else if (source === "client-view") {
      path = `/account/${accountId}/client-view?error=${encodeURIComponent(msg)}`;
    } else {
      path = `/account/${accountId}/client-view?error=${encodeURIComponent(msg)}`;
    }
    return NextResponse.redirect(new URL(path, request.nextUrl.origin));
  };

  // Handle OAuth errors
  if (error) {
    console.error("OAuth error:", error, errorDescription);
    return errorRedirect(errorDescription || error);
  }

  if (!code) {
    return errorRedirect("Missing authorization code");
  }

  const appId = process.env.INSTAGRAM_APP_ID;
  const appSecret = process.env.INSTAGRAM_APP_SECRET;
  const mongoUri = process.env.MONGODB_URI;

  if (!appId || !appSecret) {
    return errorRedirect("App not configured. Contact support.");
  }

  if (!mongoUri) {
    return errorRedirect("Database not configured. Contact support.");
  }

  const baseUrl = process.env.NEXTAUTH_URL || request.nextUrl.origin;
  const redirectUri = `${baseUrl}/api/auth/instagram/callback`;

  try {
    // Step 1: Exchange code for short-lived token
    const tokenUrl = new URL("https://graph.facebook.com/v21.0/oauth/access_token");
    tokenUrl.searchParams.set("client_id", appId);
    tokenUrl.searchParams.set("client_secret", appSecret);
    tokenUrl.searchParams.set("redirect_uri", redirectUri);
    tokenUrl.searchParams.set("code", code);

    const tokenRes = await fetch(tokenUrl.toString());
    const tokenData: FacebookTokenResponse = await tokenRes.json();

    if (tokenData.error) {
      console.error("Token exchange error:", tokenData.error);
      return errorRedirect("Connection failed. Please try again.");
    }

    const shortLivedToken = tokenData.access_token;

    // Step 2: Exchange for long-lived token (60 days)
    const longLivedUrl = new URL("https://graph.facebook.com/v21.0/oauth/access_token");
    longLivedUrl.searchParams.set("grant_type", "fb_exchange_token");
    longLivedUrl.searchParams.set("client_id", appId);
    longLivedUrl.searchParams.set("client_secret", appSecret);
    longLivedUrl.searchParams.set("fb_exchange_token", shortLivedToken);

    const longLivedRes = await fetch(longLivedUrl.toString());
    const longLivedData: FacebookTokenResponse = await longLivedRes.json();

    if (longLivedData.error) {
      console.error("Long-lived token error:", longLivedData.error);
      return errorRedirect("Connection failed. Please try again.");
    }

    const longLivedToken = longLivedData.access_token;
    const expiresIn = longLivedData.expires_in || 5184000; // Default 60 days

    // Step 3: Get user's Facebook Pages with Instagram Business Accounts
    const pagesRes = await fetch(
      `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,instagram_business_account{id,username},access_token&access_token=${longLivedToken}`
    );
    const pagesData: { data?: FacebookPage[]; error?: { message: string } } = await pagesRes.json();

    if (pagesData.error) {
      console.error("Pages fetch error:", pagesData.error);
      return errorRedirect("Could not access your Facebook Pages. Please try again.");
    }

    // Get all pages with Instagram Business Accounts
    const pagesWithInstagram = pagesData.data?.filter(
      (page) => page.instagram_business_account?.id
    ) || [];

    if (pagesWithInstagram.length === 0) {
      return errorRedirect("No Instagram Business Account found. Make sure your Instagram is linked to a Facebook Page (see Step 3).");
    }

    // Check if account already has an Instagram userId - try to match it
    const client = await MongoClient.connect(mongoUri);
    const db = client.db("strategy");
    const existingAccount = await db.collection("accounts").findOne({ id: accountId });
    const existingUserId = existingAccount?.platforms?.instagram?.userId;

    let pageWithInstagram: FacebookPage | undefined;

    // Priority 1: Match by targetUsername if provided
    if (targetUsername) {
      pageWithInstagram = pagesWithInstagram.find(
        (page) => page.instagram_business_account?.username === targetUsername
      );
    }

    // Priority 2: Match by existing userId
    if (!pageWithInstagram && existingUserId) {
      pageWithInstagram = pagesWithInstagram.find(
        (page) => page.instagram_business_account?.id === existingUserId
      );
    }

    // If no match found and multiple accounts, redirect to selector
    if (!pageWithInstagram && pagesWithInstagram.length > 1) {
      // Build links for each account
      const accountLinks = pagesWithInstagram
        .map((p) => p.instagram_business_account?.username)
        .filter(Boolean);

      await client.close();
      const selectorPath = source === "onboard"
        ? `/onboard/${accountId}?select_instagram=${encodeURIComponent(accountLinks.join(","))}`
        : `/account/${accountId}/client-view?select_instagram=${encodeURIComponent(accountLinks.join(","))}`;
      return NextResponse.redirect(
        new URL(selectorPath, request.nextUrl.origin)
      );
    }

    // Use first/only account if no existing match
    if (!pageWithInstagram) {
      pageWithInstagram = pagesWithInstagram[0];
    }

    const instagramAccount = pageWithInstagram.instagram_business_account!;
    const pageAccessToken = pageWithInstagram.access_token;

    // Step 4: Get a long-lived page access token (these don't expire for pages you manage)
    // The page access token from /me/accounts when using a long-lived user token is already long-lived

    // Step 5: Store in MongoDB (client already connected above)
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiresIn * 1000);

    await db.collection("accounts").updateOne(
      { id: accountId },
      {
        $set: {
          "platforms.instagram": {
            connected: true,
            accessToken: pageAccessToken, // Use page token - longer lived
            userId: instagramAccount.id,
            username: instagramAccount.username,
            facebookPageId: pageWithInstagram.id,
            facebookPageName: pageWithInstagram.name,
            userAccessToken: longLivedToken, // Keep user token for refresh
            connectedAt: now,
            expiresAt: expiresAt,
          },
          updatedAt: now,
        },
      }
    );

    await client.close();

    // Hand the login to publish, the only token store (System Spec §4). Strategy's
    // own copy above is legacy (kept for one-deploy rollback until Step 4).
    const pushed = await pushConnection(accountId, {
      loginType: "facebook",
      igUserId: instagramAccount.id,
      username: instagramAccount.username ?? null,
      accessToken: pageAccessToken,
      userAccessToken: longLivedToken,
      expiresAt,
      connectedAt: now,
    });
    if (!pushed.ok) {
      console.error(`[ig-connect] publish did not take the login for ${accountId}: ${pushed.error}`);
      return errorRedirect("Instagram connected, but saving the login failed. Please try connecting again.");
    }

    // Capture the baseline after the redirect is sent. `after` keeps the
    // function alive until this finishes (a bare un-awaited fetch was often
    // frozen by Vercel before it ran, so no baseline was ever saved).
    after(async () => {
      const baselineClient = await MongoClient.connect(mongoUri);
      try {
        const result = await captureBaseline(
          baselineClient.db("strategy") as unknown as BaselineDb,
          { accountId, source: "auto-connect", notes: "Auto-captured on Instagram connect" }
        );
        if (result.status === "failed") {
          console.error(`[baseline] auto-capture failed for ${accountId}: ${result.error}`);
        } else {
          console.log(`[baseline] auto-capture ${result.status} for ${accountId}`);
        }
      } catch (err) {
        console.error(`[baseline] auto-capture crashed for ${accountId}:`, err);
      } finally {
        await baselineClient.close();
      }
    });

    // Redirect to success based on source
    let redirectPath: string;
    if (source === "onboard") {
      redirectPath = `/onboard/${accountId}?instagram=connected&username=${instagramAccount.username}`;
    } else if (source === "client-view") {
      redirectPath = `/account/${accountId}/client-view?instagram=connected&username=${instagramAccount.username}`;
    } else if (!existingAccount?.notion?.postsDataSourceId) {
      // No Notion content yet: the client view would show "Oops! Account not configured".
      redirectPath = `/connected?status=ok&username=${encodeURIComponent(instagramAccount.username ?? "")}`;
    } else {
      redirectPath = `/account/${accountId}/client-view?instagram=connected&username=${instagramAccount.username}`;
    }

    const successUrl = new URL(redirectPath, request.nextUrl.origin);

    return clearNonceCookie(NextResponse.redirect(successUrl.toString()));
  } catch (err) {
    console.error("OAuth callback error:", err);
    return errorRedirect("Something went wrong. Please try again.");
  }
}
