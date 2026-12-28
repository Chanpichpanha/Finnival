import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import PlayerAvatar from './PlayerAvatar';
import { getPowerMascot } from '../utils/avatars';
import { playSelect, playPairConnect, playGameStart, playTick, playWrong } from '../utils/sound';

const POWERS = [
  { id: 'blind', name: 'Blackout', desc: 'Black out every rival’s screen for 10 seconds.' },
  { id: 'steal', name: 'Heist', desc: 'Target a rival to steal 50% of their round points if they answer right.' },
  { id: 'hint', name: 'Oracle', desc: 'Cut 2 wrong choices, reveal word clues, narrow slider range, or auto-link 1 match pair.' },
  { id: 'freeze', name: 'Deep Freeze', desc: 'Freeze one rival from answering for 10 seconds.' },
  { id: 'scramble', name: 'Scramble', desc: 'Disrupt rivals for 10s: shuffle choices, hide typing, hide slider numbers, or fog match cards.' }
];

const POWER_SELECT_DURATION_MS = 120000;

function formatMmSs(totalSeconds) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function PowerSelectScreen({ socket, room, pin, playerId }) {
  const [selected, setSelected] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [timeLeft, setTimeLeft] = useState(Math.floor(POWER_SELECT_DURATION_MS / 1000));
  const me = room?.players.find((p) => p.id === playerId);
  const isHost = room?.host?.id === playerId;
  const nonHostPlayers = room?.players.filter((p) => !p.isHost) || [];
  const chosenCount = nonHostPlayers.filter((p) => p.powerChosen).length;

  useEffect(() => {
    if (me?.powerChosen && !confirmed) setConfirmed(true);
  }, [me?.powerChosen, confirmed]);

  useEffect(() => {
    const durationMs = room?.powerSelectDurationMs || POWER_SELECT_DURATION_MS;
    const interval = setInterval(() => {
      const elapsed = (Date.now() - (room?.powerSelectStartedAt || Date.now())) / 1000;
      const remaining = Math.max(0, durationMs / 1000 - elapsed);
      setTimeLeft(Math.ceil(remaining));
    }, 250);
    return () => clearInterval(interval);
  }, [room?.powerSelectStartedAt, room?.powerSelectDurationMs]);

  const [confirmError, setConfirmError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const lastTickRef = useRef(null);

  useEffect(() => {
    if (timeLeft > 0 && timeLeft <= 5 && !confirmed && lastTickRef.current !== timeLeft) {
      lastTickRef.current = timeLeft;
      playTick(timeLeft <= 3);
    }
  }, [timeLeft, confirmed]);

  const confirmPower = () => {
    if (!selected || confirmed || confirming) return;
    setConfirming(true);
    setConfirmError(null);
    socket.emit('choosePower', { power: selected }, (res) => {
      setConfirming(false);
      if (res?.ok) {
        playPairConnect();
      } else {
        playWrong();
        setConfirmError(res?.message || 'Could not lock in your power. Please try again.');
      }
    });
  };

  const forceStart = () => {
    playGameStart();
    socket.emit('forceStartFromPowerSelect');
  };

  if (isHost) {
    return (
      <div className="screen-center">
        <motion.div
          className="card"
          style={{ textAlign: 'center', maxWidth: 600, width: '100%' }}
          initial={{ opacity: 0, scale: 0.92, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 310, damping: 24 }}
        >
          <h2 style={{ marginBottom: 8 }}>⏳ Waiting for Players to Choose Powers</h2>
          <p style={{ fontSize: '1.3rem', fontWeight: 700, color: 'var(--purple)', marginBottom: 16 }}>
            {chosenCount}/{nonHostPlayers.length} players ready
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginBottom: 24 }}>
            {nonHostPlayers.map((p) => (
              <motion.div
                key={p.id}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                style={{
                  padding: '10px 16px',
                  borderRadius: 12,
                  border: '3px solid var(--dark)',
                  background: p.powerChosen ? 'var(--green)' : 'white',
                  color: p.powerChosen ? 'var(--dark)' : 'var(--muted)',
                  fontWeight: 700,
                  minWidth: 120
                }}
              >
                <div style={{ marginBottom: 6 }}>
                  <PlayerAvatar avatar={p.avatar} name={p.name} size={40} />
                </div>
                <div>{p.name}</div>
                <div style={{ fontSize: '0.8rem' }}>{p.powerChosen ? 'Ready' : 'Picking...'}</div>
              </motion.div>
            ))}
          </div>
          <p style={{ color: 'var(--muted)', marginBottom: 16 }}>Auto-start in {formatMmSs(timeLeft)}. Force Start assigns random powers to anyone still picking.</p>
          <motion.button
            className="btn btn-primary"
            onClick={forceStart}
            style={{ width: '100%', fontSize: '1.1rem' }}
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.97 }}
          >
            🚀 Force Start
          </motion.button>
        </motion.div>
      </div>
    );
  }

  const cooldownSec = room?.settings?.powerCooldownSec ?? 120;
  const cooldownDesc = cooldownSec === -1
    ? 'Pick wisely — you can only use your power once this game!'
    : `Pick wisely — it recharges every ${cooldownSec >= 60 && cooldownSec % 60 === 0 ? `${cooldownSec / 60} minute${cooldownSec / 60 > 1 ? 's' : ''}` : `${cooldownSec} seconds`}, so you can use it again and again!`;

  return (
    <div className="screen-center">
      <motion.div
        className="card"
        style={{ textAlign: 'center', maxWidth: 700, width: '100%' }}
        initial={{ opacity: 0, scale: 0.92, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 310, damping: 24 }}
      >
        <h2 style={{ marginBottom: 8 }}>Choose Your Power</h2>
        <p style={{ marginBottom: 8, color: 'var(--muted)' }}>{cooldownDesc}</p>
        <p style={{ marginBottom: 24, fontWeight: 700, color: timeLeft <= 30 ? 'var(--red)' : 'var(--purple)' }}>
          ⏱ {formatMmSs(timeLeft)} remaining
        </p>

        {!confirmed ? (
          <>
            <div className="power-grid">
              {POWERS.map((p, i) => (
                <motion.div
                  key={p.id}
                  className={`power-card ${selected === p.id ? 'selected' : ''}`}
                  onClick={() => {
                    playSelect();
                    setSelected(p.id);
                  }}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    scale: selected === p.id ? 1.05 : 1,
                    rotate: selected === p.id ? -1.5 : 0
                  }}
                  transition={{ delay: i * 0.06, type: 'spring', stiffness: 300, damping: 20 }}
                  whileHover={{ scale: 1.06, rotate: 1.5, y: -6 }}
                  whileTap={{ scale: 0.95, rotate: -1 }}
                >
                  <div className="power-icon" style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
                    <PlayerAvatar avatar={getPowerMascot(p.id).id} name={getPowerMascot(p.id).name} size={76} borderWidth={3} />
                  </div>
                  <h3>{p.name}</h3>
                  <div style={{ fontSize: '0.75rem', fontWeight: 800, color: getPowerMascot(p.id).accent, marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                    {getPowerMascot(p.id).name}
                  </div>
                  <p style={{ fontSize: '0.9rem', color: 'var(--muted)' }}>{p.desc}</p>
                </motion.div>
              ))}
            </div>

            {confirmError && (
              <motion.p
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                style={{ color: 'var(--red)', fontWeight: 700, marginTop: 16 }}
              >
                ⚠️ {confirmError}
              </motion.p>
            )}

            <motion.button
              className="btn btn-primary"
              onClick={confirmPower}
              disabled={!selected || confirming}
              style={{ marginTop: 16, width: '100%', fontSize: '1.2rem' }}
              whileHover={!selected || confirming ? {} : { scale: 1.03 }}
              whileTap={!selected || confirming ? {} : { scale: 0.97 }}
            >
              {confirming ? 'Locking in...' : 'Confirm Power'}
            </motion.button>
          </>
        ) : (
          <motion.div
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 20 }}
            style={{ padding: 32 }}
          >
            <motion.div
              style={{ fontSize: '4rem', marginBottom: 16 }}
              animate={{ scale: [1, 1.18, 1], rotate: [0, -8, 6, 0] }}
              transition={{ duration: 0.6 }}
            >
              ✅
            </motion.div>
            <h3 style={{ marginBottom: 8 }}>Power Locked In!</h3>
            <p style={{ color: 'var(--muted)', marginBottom: 16 }}>Waiting for other players...</p>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--purple)' }}>
              {chosenCount}/{nonHostPlayers.length} players ready
            </div>
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}

export default PowerSelectScreen;


