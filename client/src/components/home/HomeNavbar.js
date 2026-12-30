import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Volume2, VolumeX, Menu, X, Hash, PlusCircle, LogOut } from 'lucide-react';
import { useAppAuth, AppUserButton } from '../../auth/AuthContext';
import { playUiClick, playToggle, playCancel } from '../../utils/sound';

function HomeNavbar({
  view,
  onNavigate,
  onScrollToSection,
  muted,
  onToggleMute,
  onSignOut,
  signingOut
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { authEnabled, isLoaded, isSignedIn, hasAuthCookie, userLabel, openSignIn, openSignUp } = useAppAuth();
  const userLikelySignedIn = isSignedIn || (!isLoaded && hasAuthCookie);

  const handleNav = (action) => {
    playUiClick();
    setMobileOpen(false);
    action();
  };

  return (
    <header className="fn-navbar">
      <div className="fn-navbar-inner">
        <button
          type="button"
          className="fn-brand"
          onClick={() => handleNav(() => onNavigate('landing'))}
          aria-label="Finnival Home"
        >
          <img src="/logo.png" alt="" width={42} height={42} decoding="async" className="fn-brand-logo" />
          <span className="fn-brand-word">FINNIVAL</span>
        </button>

        <nav className="fn-nav-links" aria-label="Main navigation">
          <button type="button" className="fn-nav-link" onClick={() => handleNav(() => onScrollToSection('features'))}>
            Features
          </button>
          <button type="button" className="fn-nav-link" onClick={() => handleNav(() => onScrollToSection('powers'))}>
            Powers
          </button>
          <button type="button" className="fn-nav-link" onClick={() => handleNav(() => onScrollToSection('mascots'))}>
            Mascots
          </button>
          <button
            type="button"
            className={`fn-nav-link ${view === 'how-to-play' ? 'is-active' : ''}`}
            onClick={() => handleNav(() => onNavigate('how-to-play'))}
          >
            How to Play
          </button>
        </nav>

        <div className="fn-nav-actions">
          <button
            type="button"
            className="fn-icon-btn"
            onClick={() => {
              playToggle();
              onToggleMute();
            }}
            title={muted ? 'Unmute Music' : 'Mute Music'}
            aria-label={muted ? 'Unmute Music' : 'Mute Music'}
          >
            {muted ? <VolumeX size={18} strokeWidth={2.4} /> : <Volume2 size={18} strokeWidth={2.4} />}
          </button>

          <button
            type="button"
            className="btn btn-success fn-nav-cta"
            onClick={() => handleNav(() => onNavigate('join'))}
          >
            <Hash size={15} strokeWidth={2.8} /> Join
          </button>
          <button
            type="button"
            className="btn btn-primary fn-nav-cta"
            onClick={() => handleNav(() => onNavigate('host'))}
          >
            <PlusCircle size={15} strokeWidth={2.5} /> Host Quiz
          </button>

          {authEnabled && (
            <div className="fn-auth-group">
              {!isLoaded && hasAuthCookie ? (
                <div className="fn-auth-skeleton" />
              ) : userLikelySignedIn && isSignedIn ? (
                <div className="fn-user-chip">
                  <AppUserButton />
                  {userLabel && <span className="fn-user-name">{userLabel}</span>}
                  <button
                    type="button"
                    className="fn-icon-btn fn-signout-btn"
                    onClick={() => {
                      playCancel();
                      onSignOut();
                    }}
                    disabled={signingOut}
                    title="Sign Out"
                    aria-label="Sign Out"
                  >
                    <LogOut size={15} strokeWidth={2.4} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="fn-signin-link"
                  onClick={() => handleNav(openSignIn)}
                >
                  Sign In
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            className="fn-icon-btn fn-hamburger"
            onClick={() => {
              playUiClick();
              setMobileOpen((prev) => !prev);
            }}
            aria-label="Toggle Menu"
          >
            {mobileOpen ? <X size={20} strokeWidth={2.5} /> : <Menu size={20} strokeWidth={2.5} />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            className="fn-mobile-menu"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
          >
            <div className="fn-mobile-menu-inner">
              <button type="button" className="fn-mobile-link" onClick={() => handleNav(() => onScrollToSection('features'))}>
                Features
              </button>
              <button type="button" className="fn-mobile-link" onClick={() => handleNav(() => onScrollToSection('powers'))}>
                Powers
              </button>
              <button type="button" className="fn-mobile-link" onClick={() => handleNav(() => onScrollToSection('mascots'))}>
                Mascots
              </button>
              <button type="button" className="fn-mobile-link" onClick={() => handleNav(() => onNavigate('how-to-play'))}>
                How to Play
              </button>
              <div className="fn-mobile-ctas">
                <button type="button" className="btn btn-success" style={{ flex: 1 }} onClick={() => handleNav(() => onNavigate('join'))}>
                  Join
                </button>
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => handleNav(() => onNavigate('host'))}>
                  Host Quiz
                </button>
              </div>
              {authEnabled && !isSignedIn && (
                <div className="fn-mobile-ctas">
                  <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => handleNav(openSignIn)}>
                    Sign In
                  </button>
                  <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => handleNav(openSignUp)}>
                    Sign Up
                  </button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

export default HomeNavbar;
