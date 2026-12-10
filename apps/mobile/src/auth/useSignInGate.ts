import { usePathname, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Alert } from 'react-native';
import { useT } from '@/i18n';
import { useAuth } from './AuthProvider';

/**
 * For screens that visitors may see (the marketplace): `requireSignIn()` is true when signed in; otherwise it asks
 * "Sign in to continue" in a native dialog, whose Sign in button opens the sign-in screen and comes back here.
 */
export function useSignInGate(): { signedIn: boolean; requireSignIn: () => boolean } {
  const { status } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const t = useT('common');
  const signedIn = status === 'authenticated';
  const requireSignIn = useCallback(() => {
    if (signedIn) return true;
    Alert.alert(t('requireAuth.title'), t('signInGate.body'), [
      { text: t('signInGate.cancel'), style: 'cancel' },
      {
        text: t('requireAuth.signIn'),
        onPress: () => router.push({ pathname: '/sign-in', params: { redirect: pathname } }),
      },
    ]);
    return false;
  }, [signedIn, router, pathname, t]);
  return { signedIn, requireSignIn };
}
