// Two shared profiles. Each has a fixed ID in the database, so every device that
// opens the site sees the same data. No login is involved.

export type ProfileId = 1 | 2;

/** Database IDs for each profile. Must match supabase/migrations/0004_shared_profiles.sql. */
export const PROFILE_IDS: Record<ProfileId, string> = {
  1: "8c4fd0a4-9e2e-43ac-a822-9f8f4272c1fe",
  2: "dc9b0be3-66c0-41a4-9dec-c31ff312b03d",
};

const ACTIVE_KEY = "andigital.activeProfile";

/** Display names. Change here to rename a profile everywhere in the app. */
export const PROFILE_NAMES: Record<ProfileId, string> = {
  1: "Andi",
  2: "Cent",
};

export function profileLabel(p: ProfileId) {
  return PROFILE_NAMES[p];
}

export function otherProfile(p: ProfileId): ProfileId {
  return p === 1 ? 2 : 1;
}

/** Which profile this device last opened. Only the choice is stored here, not any data. */
export function getActiveProfile(): ProfileId {
  try {
    return window.localStorage.getItem(ACTIVE_KEY) === "2" ? 2 : 1;
  } catch {
    return 1;
  }
}

export function setActiveProfile(p: ProfileId) {
  try {
    window.localStorage.setItem(ACTIVE_KEY, String(p));
  } catch {
    /* storage unavailable: the choice just won't be remembered */
  }
}
