const KEY = "kq:session";
const PROFILE_KEY = "kq:profile";

const FIRST = ["Kevo", "Chebet", "Wanjiru", "Otieno", "Achieng", "Kamau", "Njeri", "Mwangi", "Atieno", "Wafula",
  "Naliaka", "Baraka", "Zawadi", "Juma", "Amani", "Neema", "Kioko", "Nyokabi", "Mutua", "Wairimu", "Barasa", "Akinyi"];
const TITLES = ["the Ndovu", "the Chui", "the Simba", "the Twiga", "the Kiboko", "the Nyati", "the Tumbili",
  "the Duma", "the Kobe", "the Pundamilia", "Explorer", "Trekker", "Ranger", "Pacesetter"];

/** Swahili animal title to avatar emoji. */
const AVATARS = {
  Ndovu: "🐘", Chui: "🐆", Simba: "🦁", Twiga: "🦒", Kiboko: "🦛", Nyati: "🐃",
  Tumbili: "🐒", Duma: "🐆", Kobe: "🐢", Pundamilia: "🦓",
};

const pick = (arr) => {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return arr[n[0] % arr.length];
};

export const generateName = () => `${pick(FIRST)} ${pick(TITLES)}`;

export function avatarFor(name) {
  const hit = Object.keys(AVATARS).find((k) => String(name || "").endsWith(k));
  return hit ? AVATARS[hit] : "🥾";
}

/** A saved explorer profile (localStorage, no email or password). Null if none. */
export function getSavedProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY));
    if (p && typeof p.name === "string" && p.name.length >= 2) return p;
  } catch { /* corrupt or blocked */ }
  return null;
}

export function saveProfile(session) {
  try {
    const profile = { name: session.name, savedAt: Date.now() };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    return profile;
  } catch {
    return null; // storage blocked (private mode): caller shows a gentle notice
  }
}

export function clearSavedProfile() {
  try { localStorage.removeItem(PROFILE_KEY); } catch { /* ignore */ }
}

/**
 * Mock login. A saved profile (localStorage) wins and survives closing the browser;
 * otherwise one friendly name per tab in sessionStorage.
 */
export function getSession() {
  const saved = getSavedProfile();
  if (saved) return { name: saved.name, locked: true };
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY));
    if (s?.name) return { ...s, locked: false };
  } catch { /* corrupt or blocked: regenerate */ }
  const session = { name: generateName() };
  try { sessionStorage.setItem(KEY, JSON.stringify(session)); } catch { /* private mode */ }
  return { ...session, locked: false };
}

export function rename() {
  const session = { name: generateName() };
  try { sessionStorage.setItem(KEY, JSON.stringify(session)); } catch { /* private mode */ }
  return session;
}
