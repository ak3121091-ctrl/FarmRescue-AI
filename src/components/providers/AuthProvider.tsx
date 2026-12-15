"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  getSupabaseBrowserClient,
  getSupabaseConfigIssue,
  isSupabaseConfigured,
} from "@/lib/supabase/client";
import {
  fetchUserProfile,
  needsProfileOnboarding,
  resolveRoleFromSessionUser,
} from "@/lib/supabase/profiles";
import type { Profile, UserRole } from "@/types/api";

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  role: UserRole | null;
  isLoading: boolean;
  isConfigured: boolean;
  configIssue: string | null;
  profileError: string | null;
  needsOnboarding: boolean;
  refreshProfile: () => Promise<Profile | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const configIssue = getSupabaseConfigIssue();

  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(configured);
  const profileRequest = useRef(0);
  const activeUserIdRef = useRef<string | null>(null);

  const loadProfileForUser = useCallback(
    async (targetUser: User | null): Promise<Profile | null> => {
      const request = ++profileRequest.current;
      if (!targetUser) {
        setProfile(null);
        setProfileError(null);
        return null;
      }

      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        return null;
      }

      const { profile: loadedProfile, error } = await fetchUserProfile(
        supabase,
        targetUser.id,
      );
      if (activeUserIdRef.current !== targetUser.id || request !== profileRequest.current) {
        return null;
      }
      if (error) {
        setProfileError(error);
        setProfile(null);
        return null;
      }

      setProfileError(null);
      setProfile(loadedProfile);
      return loadedProfile;
    },
    [],
  );

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      return;
    }

    let cancelled = false;
    let authEvent = 0;

    const initializeSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (cancelled || authEvent) return;

        if (error) {
          setSession(null);
          setUser(null);
          setProfile(null);
          setProfileError(error.message);
          return;
        }

        const currentSession = data.session ?? null;
        activeUserIdRef.current = currentSession?.user?.id ?? null;
        setSession(currentSession);
        setUser(currentSession?.user ?? null);

        if (currentSession?.user) {
          await loadProfileForUser(currentSession.user);
        }
      } finally {
        if (!cancelled && !authEvent) {
          setIsLoading(false);
        }
      }
    };

    void initializeSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (cancelled) return;
      const event = ++authEvent;
      const nextUserId = nextSession?.user?.id ?? null;
      const isNewUserSession =
        nextUserId !== null && nextUserId !== activeUserIdRef.current;
      activeUserIdRef.current = nextUserId;

      setSession(nextSession);
      setUser(nextSession?.user ?? null);

      if (nextSession?.user) {
        if (isNewUserSession) {
          setProfile(null);
          setProfileError(null);
          setIsLoading(true);
        }
        void loadProfileForUser(nextSession.user).finally(() => {
          if (!cancelled && event === authEvent) {
            setIsLoading(false);
          }
        });
      } else {
        setProfile(null);
        setProfileError(null);
        setIsLoading(false);
      }
    });

    return () => {
      cancelled = true;
      activeUserIdRef.current = null;
      subscription.unsubscribe();
    };
  }, [loadProfileForUser]);

  const refreshProfile = useCallback(async () => {
    return loadProfileForUser(user);
  }, [loadProfileForUser, user]);

  const signOut = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    activeUserIdRef.current = null;
    profileRequest.current++;
    setSession(null);
    setUser(null);
    setProfile(null);
    setProfileError(null);
  }, []);

  const role = useMemo(
    () => resolveRoleFromSessionUser(user, profile),
    [user, profile],
  );

  const needsOnboarding = useMemo(
    () =>
      Boolean(
        user &&
          !profileError &&
          needsProfileOnboarding(user, profile),
      ),
    [profile, profileError, user],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      role,
      isLoading,
      isConfigured: configured,
      configIssue,
      profileError,
      needsOnboarding,
      refreshProfile,
      signOut,
    }),
    [
      session,
      user,
      profile,
      role,
      isLoading,
      configured,
      configIssue,
      profileError,
      needsOnboarding,
      refreshProfile,
      signOut,
    ],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside an AuthProvider.");
  }
  return ctx;
}
