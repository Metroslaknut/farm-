import { useCallback, useContext, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AuthContext } from '../../auth/AuthContext';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';
import { buttonClass } from '../ui/Button';

/**
 * "Sign in to continue": public pages (marketplace, shop) let visitors look around, and an action that needs an account
 * (make an offer, add to cart, save, message the seller) opens this pop-up instead of sending them away. Signing in or
 * registering brings them back to the same page. A page may give its own title and text (the community does).
 */
export function SignInPrompt({
  open,
  onClose,
  title,
  body,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  body?: string;
}) {
  const t = useT('auth');
  const location = useLocation();
  const from = location.pathname + location.search;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title ?? t('prompt.title')}
      footer={
        <>
          <Button onClick={onClose}>{t('prompt.cancel')}</Button>
          <Link className={buttonClass()} to="/farms/register" state={{ from }}>
            {t('prompt.register')}
          </Link>
          <Link
            className={buttonClass({ variant: 'primary' })}
            to="/farms/sign-in"
            state={{ from }}
          >
            {t('prompt.signIn')}
          </Link>
        </>
      }
    >
      <p>{body ?? t('prompt.body')}</p>
    </Modal>
  );
}

/**
 * For a page that visitors may see: `requireSignIn()` is true when signed in; otherwise it opens the pop-up and is
 * false. Render `prompt` once in the page.
 */
export function useSignInGate(): {
  signedIn: boolean;
  requireSignIn: () => boolean;
  prompt: ReactNode;
} {
  // Outside an AuthProvider (a page rendered on its own, as in unit tests) nothing is gated.
  const auth = useContext(AuthContext);
  const signedIn = !auth || auth.status === 'authenticated';
  const [open, setOpen] = useState(false);
  const requireSignIn = useCallback(() => {
    if (signedIn) return true;
    setOpen(true);
    return false;
  }, [signedIn]);
  return {
    signedIn,
    requireSignIn,
    prompt: <SignInPrompt open={open} onClose={() => setOpen(false)} />,
  };
}
