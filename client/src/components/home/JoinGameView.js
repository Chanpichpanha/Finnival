import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Delete, ArrowLeft, Play, Smartphone } from 'lucide-react';
import { FOLKLORE_AVATARS } from '../../utils/avatars';
import { playKeypadTone, playMascotChime, playCancel } from '../../utils/sound';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

function JoinGameView({
  joinPin,
  setJoinPin,
  name,
  setName,
  avatar,
  setAvatar,
  joinError,
  setJoinError,
  onJoin,
  onBack
}) {
  const pushDigit = (digit) => {
    if (joinPin.length >= 6) return;
    playKeypadTone(digit);
    setJoinError(null);
    setJoinPin((prev) => (prev.length < 6 ? prev + digit : prev));
  };

  const popDigit = () => {
    if (joinPin.length === 0) return;
    playKeypadTone('del');
    setJoinError(null);
    setJoinPin((prev) => prev.slice(0, -1));
  };

  const clearDigits = () => {
    if (joinPin.length === 0) return;
    playKeypadTone('clear');
    setJoinError(null);
    setJoinPin('');
  };

  // Global keyboard support (0-9, Backspace, Enter) when not typing inside the name field
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') {
        if (e.key === 'Enter' && name.trim() && joinPin.length === 6) {
          e.preventDefault();
          onJoin();
        }
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        pushDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        popDigit();
      } else if (e.key === 'Enter' && name.trim() && joinPin.length === 6) {
        e.preventDefault();
        onJoin();
      }
    };
    const onPaste = (e) => {
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      const text = e.clipboardData?.getData('text') || '';
      const digits = text.replace(/\D/g, '').slice(0, 6);
      if (digits.length > 0) {
        playKeypadTone(digits[digits.length - 1]);
        setJoinError(null);
        setJoinPin(digits);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  });

  const canJoin = name.trim().length > 0 && joinPin.length === 6;

  return (
    <div className="fn-subpage">
      <div className="fn-container fn-join-grid">
        {/* Left: Peeking Mascots + Interactive Arcade Keypad */}
        <motion.div
          className="fn-join-keypad-col"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
        >
          <div className="fn-join-peek-wrap fn-anim-bob-slow">
            <img src="/mascots/join-peek.jpg" alt="Kouprey and Chhmar peeking over the PIN keypad" width={760} height={428} decoding="async" />
          </div>

          <div className="fn-pin-machine">
            <div className="fn-pin-slots" aria-label={`Entered PIN: ${joinPin}`}>
              {[0, 1, 2, 3, 4, 5].map((slotIdx) => {
                const char = joinPin[slotIdx] || '';
                const filled = Boolean(char);
                return (
                  <motion.div
                    key={slotIdx}
                    className={`fn-pin-slot ${filled ? 'is-filled' : ''}`}
                    animate={filled ? { scale: [0.82, 1.12, 1] } : { scale: 1 }}
                    transition={{ type: 'spring', stiffness: 460, damping: 20 }}
                  >
                    {char || '•'}
                  </motion.div>
                );
              })}
            </div>

            <div className="fn-keypad-grid">
              {KEYPAD_KEYS.map((digit) => (
                <motion.button
                  key={digit}
                  type="button"
                  className="fn-key-btn"
                  onClick={() => pushDigit(digit)}
                  whileHover={{ y: -2, scale: 1.04 }}
                  whileTap={{ y: 2, scale: 0.94 }}
                >
                  {digit}
                </motion.button>
              ))}
            </div>

            <div className="fn-keypad-bottom">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={clearDigits}
                disabled={joinPin.length === 0}
                style={{ flex: 1, padding: '10px 14px', fontSize: '0.92rem' }}
              >
                Clear
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={popDigit}
                disabled={joinPin.length === 0}
                style={{ flex: 1.4, padding: '10px 14px', fontSize: '0.92rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              >
                <Delete size={17} strokeWidth={2.5} /> Delete
              </button>
            </div>
          </div>
        </motion.div>

        {/* Right: Name + Cambodian Folklore Avatar Picker */}
        <motion.div
          className="card fn-join-panel"
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.35, delay: 0.05 }}
        >
          <div className="fn-tag-pill">
            <Smartphone size={14} strokeWidth={2.5} />
            <span>No Account Needed • Any Device</span>
          </div>
          <h2 className="fn-join-heading">Join with a PIN</h2>
          <p className="fn-join-sub">Tap the keypad (or type on your keyboard), pick your folklore guardian, and jump right in.</p>

          <div style={{ marginBottom: 18 }}>
            <label className="fn-field-label">Your Name</label>
            <input
              className="input"
              type="text"
              placeholder="Enter your nickname..."
              value={name}
              onChange={(e) => {
                setJoinError(null);
                setName(e.target.value);
              }}
              maxLength={16}
              style={{ width: '100%' }}
            />
          </div>

          <div style={{ marginBottom: 20 }}>
            <label className="fn-field-label">Choose Your Avatar</label>
            <div className="fn-avatar-grid">
              {FOLKLORE_AVATARS.map((m, idx) => {
                const selected = avatar === m.id;
                return (
                  <motion.button
                    key={m.id}
                    type="button"
                    className={`fn-avatar-choice ${selected ? 'is-selected' : ''}`}
                    onClick={() => {
                      playMascotChime(idx);
                      setAvatar(m.id);
                    }}
                    whileHover={{ y: -3, scale: 1.05 }}
                    whileTap={{ scale: 0.92 }}
                    title={`${m.name} (${m.khmer}) — ${m.role}`}
                  >
                    <img src={m.image} alt={m.name} width={64} height={64} decoding="async" />
                    <span>{m.name}</span>
                  </motion.button>
                );
              })}
            </div>
          </div>

          <AnimatePresence>
            {joinError && (
              <motion.div
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: [0, -6, 6, -4, 4, 0] }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.35 }}
                className="fn-error-box"
              >
                {joinError}
              </motion.div>
            )}
          </AnimatePresence>

          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                playCancel();
                onBack();
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '12px 16px' }}
            >
              <ArrowLeft size={16} strokeWidth={2.6} /> Back
            </button>
            <motion.button
              type="button"
              className="btn btn-success"
              onClick={onJoin}
              disabled={!canJoin}
              whileHover={canJoin ? { scale: 1.02, y: -2 } : undefined}
              whileTap={canJoin ? { scale: 0.96 } : undefined}
              style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontSize: '1.1rem' }}
            >
              <Play size={18} strokeWidth={2.8} /> Join Game
            </motion.button>
          </div>
        </motion.div>
      </div>
    </div>
  );
}

export default JoinGameView;
