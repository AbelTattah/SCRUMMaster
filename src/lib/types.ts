export type PageFilter = "home" | "completed" | "in-progress" | "today" | "backlog";

export interface Sprint {
  id: string;
  user_id: string;
  name: string;
  goal: string | null;
  start_date: string;
  end_date: string;
  status: "planned" | "active" | "completed";
  created_at: string;
}

export interface SprintReview {
  id: string;
  sprint_id: string;
  user_id: string;
  went_well: string | null;
  to_improve: string | null;
  action_items: string | null;
  created_at: string;
}

export interface DailyScrumEntry {
  id: string;
  sprint_id: string;
  user_id: string;
  yesterday: string | null;
  today: string | null;
  blockers: string | null;
  created_at: string;
}

export type ScrumRole = "product_owner" | "scrum_master" | "developer";

export type NotificationKind =
  | "overdue"
  | "blocker"
  | "reminder"
  | "upcoming"
  /** Periodic "you haven't added any todos today" nudge (feed-only). */
  | "nudge";

export interface Profile {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  organization_id: string | null;
  /** Scrum accountability (Scrum Guide 2020): PO, SM or Developer. */
  scrum_role: ScrumRole | null;
  notify_browser: boolean;
  notify_email: boolean;
  /** The address its owner has proved they read; reminders need it to match email. */
  email_confirmed_for?: string | null;
  notify_lead_minutes: number;
  onboarding_complete: boolean;
  xp: number;
  /** Set when an owner created this account for an invitee; cleared on first sign-in. */
  invited_at: string | null;
  created_at: string;
}

export interface Organization {
  id: string;
  name: string;
  owner_id: string;
  /** Definition of Done checklist (one item per line). */
  definition_of_done: string | null;
  created_at: string;
}

/** A team the signed-in person belongs to (for the team switcher). */
export interface OrganizationSummary {
  id: string;
  name: string;
  owner_id: string;
}

export interface Todo {
  id: string;
  user_id: string;
  /** The team the task belongs to (its content uses that team's key); null: personal. */
  organization_id?: string | null;
  title: string;
  completed: boolean;
  start_time: string | null;
  end_time: string | null;
  assignee_id: string | null;
  sprint_id: string | null;
  story_points: number | null;
  blocker: string | null;
  due_date?: string | null;
  /** 1 urgent … 4 low. */
  priority?: number | null;
  /** Explicit board column; null derives it from the schedule. */
  status?: "todo" | "in_progress" | null;
  /** JSON description/checklist/labels — ciphertext at rest. */
  details?: string | null;
  legacy_id: number | null;
  created_at: string;
}

export interface TeamTodo extends Todo {
  owner_name: string;
  owner_avatar: string | null;
  assignee_name: string | null;
  assignee_avatar: string | null;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  is_owner: boolean;
  scrum_role: ScrumRole | null;
  todo_count: number;
  completed_count: number;
  xp: number;
  /** Not null while the person has never signed in to the account we created. */
  invited_at: string | null;
}

export interface Assignee {
  id: string;
  name: string;
  avatar_url: string | null;
}

export interface Counts {
  completed: number;
  in_progress: number;
}

export interface NotificationItem {
  key: string;
  kind: NotificationKind;
  todo_id: string;
  /** Task title — ciphertext (or legacy plaintext) for task items. */
  title: string;
  detail: string;
  /** Blocker text (ciphertext) for blocker items — composed client-side. */
  blocker?: string | null;
  start_time: string | null;
  end_time: string | null;
  sort: number;
  read: boolean;
  emailed: boolean;
}

export interface OrganizationMembership {
  organization: Organization;
  isOwner: boolean;
}

export interface CurrentUser {
  id: string;
  email: string;
  profile: Profile;
  /** The active team: the one the person is working in right now. */
  organization: Organization | null;
  /** Every team the person belongs to, the active one included. */
  organizations?: OrganizationSummary[];
  isOwner: boolean;
  hasPassword: boolean;
}
