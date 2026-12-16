"use client";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { LOGIN_REQUIRED } from "./authMode";
import { api, getToken, hasRole, onDemoChange, postJson, setToken, UNAUTHORIZED_EVENT, type AuthResponse, type AuthUser, type Role } from "./api";

interface AuthState {
  user: AuthUser | null;
  /** true until the first session check finishes */
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  setup: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
  can: (min: Role) => boolean;
}

const Ctx = createContext<AuthState | null>(null);
export const PUBLIC_PATHS = ["/login", "/forgot-password"];
/** Pages buyers open from outside: no app shell, never redirected to sign-in. */
export const STANDALONE_PATHS = ["/trust-center"];

/** Who you are while sign-in is off. Matches the API's built-in admin. */
const OPEN_ACCESS_USER: AuthUser = { id: "00000000-0000-0000-0000-000000000000", email: "admin@local", name: "Admin", role: "ADMIN" };

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [user, setUser] = useState<AuthUser | null>(LOGIN_REQUIRED ? null : OPEN_ACCESS_USER);
  const [loading, setLoading] = useState(LOGIN_REQUIRED);

  const refresh = useCallback(async () => {
    if (!LOGIN_REQUIRED) return;
    try {
      if (!getToken()) {
        // Probe the API once so an unreachable backend flips the app into demo mode, then show sign-in.
        await api("/auth/setup-status").catch(() => undefined);
        setUser(null);
        return;
      }
      setUser(await api<AuthUser>("/auth/me"));
    } catch (err) {
      // Expired or revoked session: drop the token so the sign-in page shows.
      if ((err as { status?: number }).status === 401) setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onUnauthorized = () => {
      setUser(null);
      router.replace("/login");
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    const off = onDemoChange(() => void refresh());
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
      off();
    };
  }, [refresh, router]);

  // Gate private pages (with sign-in off, the sign-in pages just go home).
  useEffect(() => {
    if (!LOGIN_REQUIRED) {
      if (PUBLIC_PATHS.includes(path)) router.replace("/");
      return;
    }
    if (STANDALONE_PATHS.includes(path)) return;
    if (!loading && !user && !PUBLIC_PATHS.includes(path)) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [loading, user, path, router]);

  const accept = (res: AuthResponse) => {
    setToken(res.token);
    setUser(res.user);
  };

  const value: AuthState = {
    user,
    loading,
    login: async (email, password) => accept(await postJson<AuthResponse>("/auth/login", { email, password })),
    setup: async (name, email, password) => accept(await postJson<AuthResponse>("/auth/setup", { name, email, password })),
    logout: () => {
      setToken(null);
      setUser(null);
      router.replace("/login");
    },
    can: (min) => hasRole(user, min),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used inside AuthProvider");
  return v;
}
