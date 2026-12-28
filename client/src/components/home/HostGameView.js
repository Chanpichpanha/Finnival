import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Rocket, LogIn, UserPlus, Ticket, Users, Layers, Zap, Hash } from 'lucide-react';
import { playUiClick, playSelect, playCancel, playGameStart } from '../../utils/sound';

function HostGameView({
  gameName,
  setGameName,
  creatingRoom,
  hostError,
  needsHostLogin,
  recentRoomNames = [],
  onCreate,
  onBack,
  openSignIn,
  openSignUp
}) {
  const displayTitle = gameName.trim() || 'Untitled Show';
  const canCreate = Boolean(gameName.trim()) && !creatingRoom;

  const handleSubmit = () => {
    if (!canCreate) return;
    playGameStart();
    onCreate();
  };

  return (
    <div className="fn-subpage fn-subpage-center">
      <div className="fn-container fn-host-grid">
        {/* Left: Live Festival Stage Pass Preview */}
        <motion.div
          className="fn-stage-pass"
          initial={{ opacity: 0, y: 18, rotate: -1.2 }}
          animate={{ opacity: 1, y: 0, rotate: -0.6 }}
          transition={{ type: 'spring', stiffness: 280, damping: 24 }}
        >
          <div className="fn-stage-pass-top">
            <span className="fn-stage-pass-brand">
              <Ticket size={16} strokeWidth={2.6} />
              FINNIVAL STAGE PASS
            </span>
            <span className="fn-stage-pass-status">
              {gameName.trim() ? 'READY' : 'DRAFT'}
            </span>
          </div>

          <div className="fn-stage-pass-body">
            <div className="fn-stage-pass-label">LIVE SHOW</div>
            <motion.div
              key={displayTitle}
              className={`fn-stage-pass-title ${gameName.trim() ? '' : 'is-placeholder'}`}
              initial={{ opacity: 0.55, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
            >
              {displayTitle}
            </motion.div>

            <div className="fn-stage-divider">
              <span className="fn-stage-notch left" />
              <span className="fn-stage-dash" />
              <span className="fn-stage-notch right" />
            </div>

            <div className="fn-stage-pin-label">
              <Hash size={13} strokeWidth={2.8} /> PIN ISSUED ON CREATE
            </div>
            <div className="fn-stage-pin-slots" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className={`fn-stage-pin-box ${gameName.trim() ? 'is-armed' : ''}`}>
                  •
                </div>
              ))}
            </div>

            <div className="fn-stage-specs">
              <span><Users size={13} strokeWidth={2.6} /> Up to 30 Qs</span>
              <span><Layers size={13} strokeWidth={2.6} /> 4 Modes</span>
              <span><Zap size={13} strokeWidth={2.6} /> 5 Powers</span>
            </div>
          </div>
        </motion.div>

        {/* Right: High-Contrast Room Setup Card */}
        <motion.div
          className="card fn-host-panel"
          initial={{ opacity: 0, x: 20, y: 8 }}
          animate={{ opacity: 1, x: 0, y: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 24, delay: 0.04 }}
        >
          <div className="fn-tag-pill">
            <Ticket size={14} strokeWidth={2.5} />
            <span>Host Booth</span>
          </div>
          <h2 className="fn-host-heading">Create a Game Room</h2>
          <p className="fn-host-sub">Name your room and open the doors.</p>

          {needsHostLogin ? (
            <div style={{ marginBottom: 22 }}>
              <p className="fn-host-login-note">
                Sign in or create a free account to host live rooms and save quiz packs.
              </p>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    playUiClick();
                    openSignIn();
                  }}
                  style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                >
                  <LogIn size={16} /> Sign In
                </button>
                <button
                  type="button"
                  className="btn btn-success"
                  onClick={() => {
                    playUiClick();
                    openSignUp();
                  }}
                  style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                >
                  <UserPlus size={16} /> Sign Up
                </button>
              </div>
            </div>
          ) : (
            <div style={{ marginBottom: 22 }}>
              <div className="fn-host-label-row">
                <label className="fn-field-label" style={{ marginBottom: 0 }}>Room Name</label>
                <span className="fn-char-count">{gameName.length}/40</span>
              </div>
              <input
                className="input"
                type="text"
                placeholder="e.g. Friday Trivia Night..."
                value={gameName}
                onChange={(e) => setGameName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canCreate) handleSubmit();
                }}
                maxLength={40}
                autoFocus
                style={{ width: '100%' }}
              />

              {recentRoomNames.length > 0 && (
                <div className="fn-recent-wrap">
                  <div className="fn-recent-label">Recent rooms</div>
                  <div className="fn-preset-chips" aria-label="Recent room names">
                    {recentRoomNames.map((prevName) => {
                      const active = gameName.trim() === prevName;
                      return (
                        <motion.button
                          key={prevName}
                          type="button"
                          className={`fn-preset-chip ${active ? 'is-active' : ''}`}
                          onClick={() => {
                            playSelect();
                            setGameName(prevName);
                          }}
                          whileHover={{ y: -2 }}
                          whileTap={{ scale: 0.95 }}
                        >
                          {prevName}
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              )}

              <AnimatePresence>
                {hostError && (
                  <motion.div
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: [0, -6, 6, -4, 4, 0] }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.35 }}
                    className="fn-error-box"
                    style={{ marginTop: 12, marginBottom: 0 }}
                  >
                    {hostError}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                playCancel();
                onBack();
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <ArrowLeft size={16} strokeWidth={2.6} /> Back
            </button>
            {!needsHostLogin && (
              <motion.button
                type="button"
                className="btn btn-primary"
                onClick={handleSubmit}
                disabled={!canCreate}
                whileHover={!canCreate ? undefined : { scale: 1.02, y: -2 }}
                whileTap={!canCreate ? undefined : { scale: 0.96 }}
                style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
              >
                <Rocket size={17} strokeWidth={2.5} /> {creatingRoom ? 'Opening...' : 'Open Game Room'}
              </motion.button>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}

export default HostGameView;
