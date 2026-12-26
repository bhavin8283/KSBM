import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { StaffProfile } from '../types';
import { useStore } from './StoreContext';

const SAVED_USER_KEY = 'ksbm_auth_saved_user';
const SESSION_USER_KEY = 'ksbm_auth_session_user';
const REMEMBER_PREF_KEY = 'ksbm_auth_remember_device';

interface SavedLoginRecord {
  userId: string;
  savedAt: number;
}

function readStoredUserId(storage: Storage, key: string): string | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLoginRecord>;
    return typeof parsed?.userId === 'string' && parsed.userId.trim() ? parsed.userId : null;
  } catch {
    return null;
  }
}

function readInitialUserId(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    readStoredUserId(window.localStorage, SAVED_USER_KEY) ||
    readStoredUserId(window.sessionStorage, SESSION_USER_KEY)
  );
}

function readInitialRememberPref(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(REMEMBER_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

function clearStoredSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SAVED_USER_KEY);
    window.sessionStorage.removeItem(SESSION_USER_KEY);
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

interface LoginResult {
  success: boolean;
  user?: StaffProfile;
  error?: string;
}

interface LoginOptions {
  rememberOnDevice?: boolean;
}

interface AuthContextValue {
  currentUser: StaffProfile | null;
  isAuthenticated: boolean;
  staffProfiles: StaffProfile[];
  rememberDevice: boolean;
  isDeviceLoginSaved: boolean;
  setRememberDevice: (value: boolean) => void;
  loginWithPin: (pin: string, options?: LoginOptions) => LoginResult;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { staffList } = useStore();
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => readInitialUserId());
  const [rememberDevice, setRememberDeviceState] = useState<boolean>(() => readInitialRememberPref());
  const [isDeviceLoginSaved, setIsDeviceLoginSaved] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(readStoredUserId(window.localStorage, SAVED_USER_KEY)) : false
  );

  const setRememberDevice = useCallback((value: boolean) => {
    setRememberDeviceState(value);
    try {
      window.localStorage.setItem(REMEMBER_PREF_KEY, value ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const currentUser = useMemo(() => {
    if (!currentUserId) return null;
    const found = staffList.find((member) => member.id === currentUserId);
    if (!found || !found.active) return null;
    return found;
  }, [currentUserId, staffList]);

  // Clear saved device login automatically if the profile is deleted or deactivated
  useEffect(() => {
    if (currentUserId && !currentUser) {
      setCurrentUserId(null);
      setIsDeviceLoginSaved(false);
      clearStoredSession();
    }
  }, [currentUserId, currentUser]);

  const loginWithPin = useCallback(
    (pin: string, options?: LoginOptions): LoginResult => {
      const normalizedPin = pin.trim();
      const matched = staffList.find((profile) => profile.pin === normalizedPin);

      if (!matched) {
        return {
          success: false,
          error: 'Invalid 4-digit staff PIN. Please try again or contact your Store Admin.',
        };
      }

      if (!matched.active) {
        return {
          success: false,
          error: `${matched.name}'s account is currently inactive. Contact Store Admin.`,
        };
      }

      const shouldPersistOnDevice = options?.rememberOnDevice ?? rememberDevice;
      setCurrentUserId(matched.id);
      setRememberDevice(shouldPersistOnDevice);

      try {
        const record: SavedLoginRecord = {
          userId: matched.id,
          savedAt: Date.now(),
        };
        if (shouldPersistOnDevice) {
          window.localStorage.setItem(SAVED_USER_KEY, JSON.stringify(record));
          window.sessionStorage.removeItem(SESSION_USER_KEY);
          setIsDeviceLoginSaved(true);
        } else {
          window.localStorage.removeItem(SAVED_USER_KEY);
          window.sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(record));
          setIsDeviceLoginSaved(false);
        }
      } catch {
        // Ignore storage errors
      }

      return { success: true, user: matched };
    },
    [staffList, rememberDevice, setRememberDevice]
  );

  const logout = useCallback(() => {
    setCurrentUserId(null);
    setIsDeviceLoginSaved(false);
    clearStoredSession();
  }, []);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      currentUser,
      isAuthenticated: currentUser !== null,
      staffProfiles: staffList,
      rememberDevice,
      isDeviceLoginSaved,
      setRememberDevice,
      loginWithPin,
      logout,
    }),
    [currentUser, staffList, rememberDevice, isDeviceLoginSaved, setRememberDevice, loginWithPin, logout]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
