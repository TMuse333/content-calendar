/**
 * Account Types for Strategy App
 *
 * The StrategyAccount is the central config for a client.
 *
 * Data ownership:
 * - Notion OWNS: Posts, Topics, Patterns (strategy content)
 * - MongoDB OWNS: IG metrics, insights, reports (tracking data)
 *
 * This app reads strategy from Notion and tracks performance in MongoDB.
 */

import { ObjectId } from "mongodb";
import type { NotionConfig } from "../notion/types";

// Account status
export type AccountStatus = "active" | "inactive" | "suspended";

// Underlying human needs (why people care)
export type UnderlyingNeed =
  | "security"    // They want to feel safe / reduce risk
  | "status"      // They want to be seen as X
  | "belonging"   // They want to be part of something
  | "autonomy"    // They want control over their situation
  | "certainty"   // They want to know the path forward
  | "growth"      // They want to become better
  | "meaning";    // They want what they do to matter

// Information point - a piece of info you're trying to transmit
export interface InformationPoint {
  id: string;
  text: string;
  // Future: could add priority, examples, etc.
}

// Campaign - a focused effort to transmit certain information
export interface Campaign {
  id: string;
  name: string;
  description?: string;
  informationPoints: InformationPoint[];

  // Audience & approach
  underlyingNeed?: UnderlyingNeed | null;
  secondaryNeed?: UnderlyingNeed | null;
  deliveryStyle?: string | null;  // "calm-authority", "energetic", "educational", etc.

  // Schedule goals
  postsPerWeek?: number;
  startDate?: Date;
  endDate?: Date;

  status: "active" | "paused" | "completed";
  createdAt: Date;
  updatedAt: Date;
}

// Platform connection (Instagram, etc.)
export interface InstagramConnection {
  connected: boolean;
  /** "instagram" = Business Login for Instagram (graph.instagram.com); missing = Facebook Login. */
  apiHost?: "facebook" | "instagram";
  accessToken?: string;          // Page access token (long-lived)
  userId?: string;               // Instagram Business Account ID
  username?: string;             // Instagram username
  userAccessToken?: string;      // User access token (for refresh)
  facebookPageId?: string;       // Connected Facebook Page ID
  facebookPageName?: string;     // Connected Facebook Page name
  connectedAt?: Date;
  expiresAt?: Date;              // When the token expires
  lastRefreshedAt?: Date;        // Last token refresh
}

export interface PlatformConnections {
  instagram?: InstagramConnection;
  // Future: tiktok, youtube, linkedin, etc.
}

// Per-client chatbot/site persona config (Strategy app owns, website agent reads read-only)
export interface AgentConfig {
  displayName: string;             // "Greg", "Sam"
  fullName: string;
  title: string;                   // "REALTOR®"
  brokerage?: string;
  region: string;                  // human label, e.g. "the Greater Toronto Area"
  serviceAreas: string[];          // lowercase place names the agent serves
  timezone: string;                // IANA, e.g. "America/Toronto"
  notifyEmail: string;             // where lead briefs go
  meeting: { minutes: number; mode: "phone" | "video" | "in person" };
  voiceNotes?: string;             // extra tone guidance for the prompt
}

// Brand config
export interface BrandConfig {
  primaryColor?: string;
  secondaryColor?: string;
  headshotUrl?: string;
  logoUrl?: string;
}

// Client billing status
export interface BillingStatus {
  status?: "unpaid" | "paid";
  paidAt?: Date;
  /** The signed term, as sold in the purser (onboard). Written by the activation handoff. */
  term?: BillingTerm;
}

export interface BillingTerm {
  orderId: string;          // purser order id, e.g. "0003"
  start: string;            // YYYY-MM-DD, first day of service
  end: string;              // YYYY-MM-DD, last day of service
  monthly: number;          // CAD per month (what they pay)
  scheduled: boolean;       // card on file + Stripe schedule created
  stripeMode: "test" | "live";
}

// Package limits for deliverables
export interface PackageLimits {
  carousels?: number;
  graphics?: number;
  videos?: number;
  /** What was sold (snapshot from the signed order). Written by the activation handoff. */
  plan?: SoldPlan;
}

export interface SoldPlan {
  name: string;
  videosPerMonth: number;
  storyCalls: number;
  entitlements: string[];
}

/** The Activation cycle's record on the account (notify: src/lib/cycles.ts, A4–A8). */
export interface ActivationRecord {
  source: "onboard";
  linkedAt: Date;
  created: boolean;          // true = this door created the account; false = linked an existing one
  dealAt?: Date;
  dealHash?: string;
  notionAt?: Date;
  driveAt?: Date;
  baselineId?: string;       // publish baselines.baselineId (A5)
  baselineAt?: Date;
  reviewId?: string;         // strategy intake_reviews id (A6)
  initializedAt?: Date;      // A7: operator marked the tree ready
  scheduleApprovedAt?: Date; // the videos approved (rev 4)
  /** A8–A9: the month-1 plan shared with the client (strategy.plans) */
  plan?: { id: string; sharedAt?: Date; approvedAt?: Date; approved?: number; total?: number };
}

// Client review portal config
export interface ReviewPortal {
  token?: string;
  tokenExpiresAt?: Date;
  tokenCreatedAt?: Date;
  // Checklist items for "What I need from you"
  checklist?: {
    id: string;
    text: string;
    completed: boolean;
  }[];
}

// Entropy level mix (see docs/ENTROPY_LEVELS.md)
export interface EntropyMix {
  L1: number;  // Identity %
  L2: number;  // Offer %
  L3: number;  // Process %
  L4: number;  // Proof %
  L5: number;  // Expertise %
  L6: number;  // Situations %
  L7: number;  // Personality %
}

// Monthly content goals by level
export interface MonthlyContentGoals {
  month: string;  // "2024-01"
  targets: Partial<Record<"L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7", number>>;
  completed: Partial<Record<"L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7", number>>;
}

// Content strategy - entropy audit and goals
export interface ContentStrategy {
  // Audit results
  auditedAt?: Date;
  postsAudited?: number;
  currentMix?: EntropyMix;
  gaps?: ("L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7")[];

  // Target mix (ideal distribution)
  targetMix?: EntropyMix;

  // Monthly goals
  monthlyGoals?: MonthlyContentGoals;

  // Domain-specific examples for each level (helps LLM generate)
  levelExamples?: Partial<Record<"L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7", string[]>>;

  // Audit history
  auditHistory?: {
    date: Date;
    postsAudited: number;
    mix: EntropyMix;
  }[];
}

// Main StrategyAccount interface
export interface StrategyAccount {
  _id?: ObjectId;
  id: string;                     // Unique slug (e.g., "greg-caseley")
  name: string;                   // Display name
  handle?: string;                // Social handle (e.g., "@gregcaseley")
  email?: string;

  // Niche targeting
  niches?: string[];              // ["first-time buyers", "luxury sellers", "investors"]
  primaryNiche?: string;          // Main focus

  // Notion integration - where strategy lives
  notion?: NotionConfig;

  // Platform connections (for tracking)
  platforms: PlatformConnections;

  // Branding
  brand?: BrandConfig;

  // Client review portal
  billing?: BillingStatus;
  package?: PackageLimits;
  reviewPortal?: ReviewPortal;

  // Google Drive integration (for assets)
  driveFolderId?: string;

  // Per-client chatbot/site persona (website agent reads this read-only)
  agent?: AgentConfig;

  // True for demo/test accounts (never mix with real client data)
  isDemo?: boolean;

  // The Activation cycle (onboard → strategy init). Absent on accounts set up by hand.
  activation?: ActivationRecord;

  // Who speaks to whom (rev 4 B1): e.g. { speaker: "Syntellic, a marketing agency", audience: "real estate agents" }.
  // The tree's rules are constant; this relationship is what varies per client.
  relationship?: { speaker: string; audience: string; setAt?: Date };

  // The client's Waterline home (/c/<token>): one revocable token per account.
  clientHome?: { token: string; createdAt: Date; revokedAt?: Date };

  // Written by captureBaseline (lib/baseline/capture.ts); typed here for readers.
  baselineStatus?: { state: string; baselineId?: string; capturedAt?: string | Date; source?: string; attemptedAt?: string | Date; error?: string };

  // Metadata
  status: AccountStatus;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;

  // DEPRECATED - use Notion Topics/Posts instead
  campaigns?: Campaign[];
  contentStrategy?: ContentStrategy;
}

// Request types
export interface CreateAccountRequest {
  id?: string;                    // Auto-generated from name if not provided
  name: string;
  handle?: string;
  email?: string;
  brand?: BrandConfig;
}

export interface UpdateAccountRequest {
  name?: string;
  handle?: string;
  email?: string;
  status?: AccountStatus;
  brand?: Partial<BrandConfig>;
  platforms?: Partial<PlatformConnections>;
  driveFolderId?: string;
  agent?: AgentConfig;        // chatbot/site persona (website agent reads this)
  isDemo?: boolean;
}

// Campaign request types
export interface CreateCampaignRequest {
  name: string;
  description?: string;
  informationPoints?: InformationPoint[];
  underlyingNeed?: UnderlyingNeed;
  secondaryNeed?: UnderlyingNeed;
  deliveryStyle?: string;
  postsPerWeek?: number;
  startDate?: string;
  endDate?: string;
}

export interface UpdateCampaignRequest {
  name?: string;
  description?: string;
  informationPoints?: InformationPoint[];
  underlyingNeed?: UnderlyingNeed | null;
  secondaryNeed?: UnderlyingNeed | null;
  deliveryStyle?: string | null;
  postsPerWeek?: number;
  startDate?: string;
  endDate?: string;
  status?: "active" | "paused" | "completed";
}
