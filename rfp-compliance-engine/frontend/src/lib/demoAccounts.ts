/** Sign-in accounts for demo mode; the same ones `npm run seed:users` creates on a real backend. */
export const DEMO_PASSWORD = "Demo@12345";
export const DEMO_ACCOUNTS = [
  { email: "admin@demo.rfpengine.app", role: "Admin", name: "Priya Nair" },
  { email: "reviewer@demo.rfpengine.app", role: "Reviewer", name: "Marcus Lee" },
  { email: "viewer@demo.rfpengine.app", role: "Viewer", name: "Dana Whitfield" },
] as const;
