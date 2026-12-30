import React, { useState, useEffect, useRef, useCallback } from 'react';
import io from 'socket.io-client';
import { AnimatePresence, motion } from 'framer-motion';
import LobbyScreen from './components/LobbyScreen';
import PowerSelectScreen from './components/PowerSelectScreen';
import GameScreen from './components/GameScreen';
import LeaderboardScreen from './components/LeaderboardScreen';
import ResultsScreen from './components/ResultsScreen';
import Toast from './components/Toast';
import { Volume2, VolumeX } from 'lucide-react';
import HomeNavbar from './components/home/HomeNavbar';
import LandingView from './components/home/LandingView';
import JoinGameView from './components/home/JoinGameView';
import HostGameView from './components/home/HostGameView';
import InfoPageView from './components/home/InfoPageView';
import { DEFAULT_AVATAR_ID, FOLKLORE_AVATARS } from './utils/avatars';
import { preloadImages } from './utils/imageUrl';
import {
  isMuted,
  toggleMute,
  playUiClick,
  playToggle,
  playGameStart,
  playJoin,
  playWrong,
  startHomeMusic,
  stopHomeMusic
} from './utils/sound';
import { useAppAuth, AppUserButton } from './auth/AuthContext';
import './App.css';

const SERVER_PORT = 3001;
const serverUrl = process.env.REACT_APP_SERVER_URL || `${window.location.protocol}//${window.location.hostname}:${SERVER_PORT}`;
const socket = io(serverUrl);

function clearStoredRoomSession() {
  sessionStorage.removeItem('finnival-pin');
  sessionStorage.removeItem('finnival-sessionToken');
  sessionStorage.removeItem('finnival-playerId');
  sessionStorage.removeItem('finnival-role');
}

const screenVariants = {
  initial: { opacity: 0, scale: 0.95, y: 22 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97, y: -16 }
};

const screenTransition = { type: 'spring', stiffness: 290, damping: 24, mass: 0.85 };

function App() {
  const [screen, setScreen] = useState('home');
  const [pin, setPin] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [room, setRoom] = useState(null);
  const [toast, setToast] = useState(null);
  const [gameState, setGameState] = useState(null);
  const [answerCount, setAnswerCount] = useState(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [socketConnected, setSocketConnected] = useState(() => socket.connected);
  const [signingOut, setSigningOut] = useState(false);
  const [muted, setLocalMuted] = useState(isMuted());
  const { authEnabled, isLoaded, isSignedIn, hasAuthCookie, userId, userLabel, getToken, openSignIn, openSignUp, signOut } = useAppAuth();

  const screenRef = useRef(screen);
  screenRef.current = screen;
  const roomRef = useRef(room);
  roomRef.current = room;
  const playerIdRef = useRef(playerId);
  playerIdRef.current = playerId;
  const prevUserIdRef = useRef(null);
  const toastTimerRef = useRef(null);
  const authStateRef = useRef({ authEnabled, isLoaded, isSignedIn, userId, getToken });
  authStateRef.current = { authEnabled, isLoaded, isSignedIn, userId, getToken };

  const showLocalToast = useCallback((text, tone = 'info', durationMs = 3000) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), durationMs);
  }, []);

  const exitRoomWithToast = useCallback((toastText, tone = 'warn', durationMs = 4500) => {
    clearStoredRoomSession();
    setRoom(null);
    setGameState(null);
    setPin('');
    setScreen('home');
    if (toastText) {
      showLocalToast(toastText, tone, durationMs);
    }
  }, [showLocalToast]);

  const applyRejoinResult = useCallback((res, savedPin) => {
    if (res?.ok) {
      setPin(savedPin);
      setPlayerId(socket.id);
      if (res.sessionToken) {
        sessionStorage.setItem('finnival-sessionToken', res.sessionToken);
      }
      sessionStorage.setItem('finnival-role', res.isHost ? 'host' : 'player');
      setRoom(res.snapshot);
      const stateToScreen = { lobby: 'lobby', powerSelect: 'powerSelect', leaderboard: 'leaderboard', results: 'results' };
      setScreen(stateToScreen[res.snapshot.state] || 'game');

      if (res.snapshot.state === 'question' || res.snapshot.state === 'reveal') {
        const qIndex = res.snapshot.questionIndex;
        const activeQ = res.activeQuestion || res.snapshot.questions[qIndex];
        setGameState({
          index: qIndex,
          question: activeQ,
          total: res.snapshot.totalQuestions,
          startedAt: res.startedAt || Date.now(),
          endsAt: res.endsAt || (Date.now() + (activeQ?.timeLimit || 20) * 1000),
          pausedAt: res.pausedAt || null,
          isReveal: res.snapshot.state === 'reveal',
          hasSubmitted: res.hasSubmitted,
          correctAnswer: res.snapshot.state === 'reveal' ? (res.correctAnswer ?? res.snapshot.questions[qIndex]?.correctAnswer) : undefined,
          correctAnswerText: res.snapshot.state === 'reveal' ? (res.correctAnswerText ?? res.snapshot.questions[qIndex]?.correctAnswerText) : undefined,
          acceptedAnswers: res.snapshot.state === 'reveal' ? (res.acceptedAnswers ?? res.snapshot.questions[qIndex]?.acceptedAnswers) : undefined,
          correctNumber: res.snapshot.state === 'reveal' ? (res.correctNumber ?? res.snapshot.questions[qIndex]?.correctNumber) : undefined,
          playerResults: res.snapshot.state === 'reveal' ? res.playerResults : undefined
        });
      }
    } else {
      clearStoredRoomSession();
      setPlayerId(socket.id);
      setRoom(null);
      setGameState(null);
      setPin('');
      setScreen('home');
      if (res?.disconnectedTimeout) {
        showLocalToast('📡 Disconnected', 'warn', 4500);
      }
    }
  }, [showLocalToast]);

  useEffect(() => {
    const onMuteChange = (e) => setLocalMuted(e.detail.muted);
    window.addEventListener('finnival_mute_change', onMuteChange);
    return () => window.removeEventListener('finnival_mute_change', onMuteChange);
  }, []);

  // Warm-preload compact folklore avatars and keypad art during idle time so sub-screens paint instantly
  useEffect(() => {
    const timer = setTimeout(() => {
      const urls = [...FOLKLORE_AVATARS.map((a) => a.image), '/mascots/join-peek.jpg'];
      urls.forEach((src) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = src;
      });
    }, 250);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const syncSocketToken = async () => {
      if (!authEnabled) return;
      const token = isSignedIn ? await getToken() : null;
      if (!active) return;
      socket.auth = token ? { token } : {};
      if (socketConnected) {
        socket.emit('syncAuth', { authToken: token });
      }
    };
    syncSocketToken();

    if (isLoaded) {
      const prevUser = prevUserIdRef.current;
      prevUserIdRef.current = userId || null;
      if (prevUser && prevUser !== userId) {
        const isHostingNow = screenRef.current !== 'home' && roomRef.current?.host?.id === playerIdRef.current;
        if (isHostingNow) {
          socket.emit('abandonLobby');
          clearStoredRoomSession();
          setRoom(null);
          setGameState(null);
          setPin('');
          setScreen('home');
          showLocalToast(userId ? 'Switched account — previous lobby closed' : 'Signed out — active lobby closed', 'info');
        }
      }
    }

    return () => {
      active = false;
    };
  }, [authEnabled, isLoaded, isSignedIn, userId, socketConnected, getToken, showLocalToast]);

  useEffect(() => {
    if (!socketConnected || !authEnabled || !isLoaded) return;
    const savedPin = sessionStorage.getItem('finnival-pin');
    const savedToken = sessionStorage.getItem('finnival-sessionToken') || sessionStorage.getItem('finnival-playerId');
    const savedRole = sessionStorage.getItem('finnival-role');

    if (!savedPin || !savedToken || savedRole === 'player') return;

    const alreadyInRoomOnThisSocket = Boolean(
      roomRef.current &&
      (roomRef.current.host?.id === socket.id || roomRef.current.players?.some((p) => p.id === socket.id))
    );
    if (alreadyInRoomOnThisSocket) return;

    if (savedRole === 'host' && !isSignedIn) {
      socket.emit('abandonLobby', { pin: savedPin, sessionToken: savedToken });
      clearStoredRoomSession();
      return;
    }

    let cancelled = false;
    (async () => {
      const authToken = isSignedIn ? await getToken() : null;
      if (cancelled) return;
      socket.emit('rejoinRoom', { pin: savedPin, sessionToken: savedToken, playerId: savedToken, authToken }, (res) => {
        if (!cancelled) applyRejoinResult(res, savedPin);
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [socketConnected, authEnabled, isLoaded, isSignedIn, getToken, applyRejoinResult]);

  useEffect(() => {
    socket.on('connect', () => {
      setConnectionLost(false);
      setSocketConnected(true);
      setPlayerId(socket.id);

      const savedPin = sessionStorage.getItem('finnival-pin');
      const savedToken = sessionStorage.getItem('finnival-sessionToken') || sessionStorage.getItem('finnival-playerId');
      const savedRole = sessionStorage.getItem('finnival-role');

      if (savedPin && savedToken && (!authStateRef.current.authEnabled || savedRole === 'player')) {
        socket.emit('rejoinRoom', { pin: savedPin, sessionToken: savedToken, playerId: savedToken }, (res) => {
          applyRejoinResult(res, savedPin);
        });
      }
    });

    socket.on('roomUpdate', (snapshot) => {
      setRoom(snapshot);
      if (snapshot?.questions) {
        preloadImages(snapshot.questions);
      }
    });

    socket.on('toast', (msg) => {
      showLocalToast(msg?.text, msg?.tone);
    });

    socket.on('gameStarted', () => {
      setScreen('powerSelect');
    });

    socket.on('questionStart', (data) => {
      setGameState(data);
      setAnswerCount(null);
      setScreen('game');
      if (data?.question) {
        preloadImages([data.question]);
      }
    });

    socket.on('answerCount', (data) => {
      setAnswerCount(data);
    });

    socket.on('timerPaused', (data) => {
      setGameState((prev) => (prev ? { ...prev, pausedAt: Date.now(), remainingMs: data?.remainingMs } : prev));
    });

    socket.on('timerResumed', (data) => {
      setGameState((prev) => (prev ? { ...prev, endsAt: data.endsAt, startedAt: data.startedAt || prev.startedAt, pausedAt: null } : prev));
    });

    socket.on('answerReveal', (data) => {
      setGameState((prev) => ({ ...prev, ...data, isReveal: true }));
    });

    socket.on('leaderboardUpdate', (data) => {
      setGameState((prev) => ({ ...prev, ...data, isReveal: false }));
      setScreen('leaderboard');
    });

    socket.on('gameOver', (data) => {
      setGameState(data);
      setScreen('results');
    });

    socket.on('backToLobby', () => {
      setScreen('lobby');
      setGameState(null);
    });

    socket.on('hostLeft', () => {
      exitRoomWithToast('⚠️ Host disconnected from the lobby.');
    });

    socket.on('roomClosed', (data) => {
      exitRoomWithToast(`🚪 ${data?.message || 'Host closed the lobby.'}`);
    });

    socket.on('kicked', (data) => {
      exitRoomWithToast(`🚫 ${data?.message || 'You were removed from the lobby.'}`);
    });

    socket.on('disconnectedFromLobby', (data) => {
      exitRoomWithToast(`📡 ${data?.message || 'Disconnected'}`);
    });

    socket.on('disconnect', (reason) => {
      setSocketConnected(false);
      if (reason !== 'io client disconnect') setConnectionLost(true);
    });

    socket.on('connect_error', () => {
      setSocketConnected(false);
      setConnectionLost(true);
    });

    return () => {
      socket.off('connect');
      socket.off('roomUpdate');
      socket.off('toast');
      socket.off('gameStarted');
      socket.off('questionStart');
      socket.off('answerCount');
      socket.off('timerPaused');
      socket.off('timerResumed');
      socket.off('answerReveal');
      socket.off('leaderboardUpdate');
      socket.off('gameOver');
      socket.off('backToLobby');
      socket.off('hostLeft');
      socket.off('roomClosed');
      socket.off('kicked');
      socket.off('disconnectedFromLobby');
      socket.off('disconnect');
      socket.off('connect_error');
    };
  }, [applyRejoinResult, exitRoomWithToast, showLocalToast]);

  useEffect(() => {
    const notifyPresence = (away) => {
      if (screenRef.current === 'home') return;
      const isPlayer = sessionStorage.getItem('finnival-role') === 'player' && roomRef.current?.host?.id !== playerIdRef.current;
      if (!isPlayer) return;
      if (!away && !socket.connected) {
        socket.connect();
        return;
      }
      if (socket.connected) {
        socket.emit('playerPresence', { away }, (res) => {
          if (!away && res && res.ok === false && res.disconnectedTimeout) {
            exitRoomWithToast(`📡 ${res.message || 'Disconnected'}`);
          }
        });
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        notifyPresence(true);
      } else if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        notifyPresence(false);
      }
    };

    const handleOffline = () => notifyPresence(true);
    const handleOnline = () => {
      if (document.visibilityState === 'visible') {
        notifyPresence(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [exitRoomWithToast]);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    const isHostingNow = screenRef.current !== 'home' && roomRef.current?.host?.id === playerIdRef.current;
    if (isHostingNow) {
      socket.emit('abandonLobby');
      clearStoredRoomSession();
      setRoom(null);
      setGameState(null);
      setPin('');
      setScreen('home');
    }
    prevUserIdRef.current = null;
    try {
      await signOut();
      showLocalToast(isHostingNow ? 'Signed out — active lobby closed' : 'Signed out', 'info');
    } finally {
      setSigningOut(false);
    }
  };

  const renderScreen = () => {
    switch (screen) {
      case 'home':
        return (
          <HomeExperience
            socket={socket}
            setScreen={setScreen}
            setPin={setPin}
            setPlayerId={setPlayerId}
            setRoom={setRoom}
            muted={muted}
            onToggleMute={() => setLocalMuted(toggleMute())}
            onSignOut={handleSignOut}
            signingOut={signingOut}
          />
        );
      case 'lobby':
        return <LobbyScreen socket={socket} room={room} pin={pin} playerId={playerId} setScreen={setScreen} />;
      case 'powerSelect':
        return <PowerSelectScreen socket={socket} room={room} pin={pin} playerId={playerId} />;
      case 'game':
        return <GameScreen socket={socket} gameState={gameState} room={room} pin={pin} playerId={playerId} answerCount={answerCount} />;
      case 'leaderboard':
        return <LeaderboardScreen socket={socket} gameState={gameState} room={room} pin={pin} playerId={playerId} />;
      case 'results':
        return <ResultsScreen socket={socket} gameState={gameState} room={room} playerId={playerId} pin={pin} setScreen={setScreen} />;
      default:
        return (
          <HomeExperience
            socket={socket}
            setScreen={setScreen}
            setPin={setPin}
            setPlayerId={setPlayerId}
            setRoom={setRoom}
            muted={muted}
            onToggleMute={() => setLocalMuted(toggleMute())}
            onSignOut={handleSignOut}
            signingOut={signingOut}
          />
        );
    }
  };

  return (
    <div className="App">
      <div className="ambient-bg" aria-hidden="true">
        <div className="ambient-orb ambient-orb-1" />
        <div className="ambient-orb ambient-orb-2" />
        <div className="ambient-orb ambient-orb-3" />
      </div>
      {authEnabled && screen === 'lobby' && (
        <motion.div
          initial={{ opacity: 0, y: -18, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 360, damping: 26 }}
          style={{
            position: 'fixed',
            top: 14,
            left: 14,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            background: 'rgba(30, 24, 53, 0.85)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255, 255, 255, 0.2)',
            borderRadius: '999px',
            padding: (isSignedIn || (!isLoaded && hasAuthCookie)) ? '4px 12px 4px 6px' : '4px 6px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
            minHeight: 38
          }}
        >
          {!isLoaded && hasAuthCookie ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 8px' }}>
              <div
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.25)',
                  animation: 'pulse 1.2s ease-in-out infinite'
                }}
              />
              <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: '0.8rem', fontWeight: 600 }}>Loading...</span>
            </div>
          ) : isSignedIn ? (
            <>
              <AppUserButton />
              {userLabel && (
                <span style={{ color: 'white', fontWeight: 700, fontSize: '0.84rem', maxWidth: 'clamp(64px, 18vw, 130px)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {userLabel}
                </span>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleSignOut}
                disabled={signingOut}
                style={{ padding: '4px 10px', fontSize: '0.78rem', borderRadius: '999px', whiteSpace: 'nowrap' }}
                title="Sign out of your account"
              >
                {signingOut ? 'Signing out...' : 'Sign Out'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={openSignIn}
                style={{ padding: '5px 12px', fontSize: '0.82rem', borderRadius: '999px' }}
              >
                Sign In
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={openSignUp}
                style={{ padding: '5px 12px', fontSize: '0.82rem', borderRadius: '999px' }}
              >
                Sign Up
              </button>
            </>
          )}
        </motion.div>
      )}
      {screen !== 'home' && (
        <motion.button
          type="button"
          onClick={() => {
            playToggle();
            const next = toggleMute();
            setLocalMuted(next);
          }}
          className="btn btn-secondary"
          initial={{ opacity: 0, y: -18, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 360, damping: 26, delay: 0.04 }}
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
          style={{
            position: 'fixed',
            top: 14,
            right: 14,
            zIndex: 9999,
            padding: '6px 12px',
            borderRadius: '999px',
            fontSize: '0.88rem',
            boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            background: 'rgba(30, 24, 53, 0.85)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255, 255, 255, 0.2)',
            cursor: 'pointer'
          }}
          title={muted ? 'Unmute Music' : 'Mute Music'}
          aria-label={muted ? 'Unmute Music' : 'Mute Music'}
        >
          {muted ? <VolumeX size={16} strokeWidth={2.4} /> : <Volume2 size={16} strokeWidth={2.4} />}
          <span>{muted ? 'Music Off' : 'Music'}</span>
        </motion.button>
      )}
      <AnimatePresence>
        {connectionLost && (
          <motion.div
            key="connection-lost"
            className="connection-banner"
            initial={{ opacity: 0, y: -40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -40 }}
          >
            ⚠️ Connection lost — trying to reconnect...
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {toast && <Toast key="toast" message={toast.text} tone={toast.tone} />}
      </AnimatePresence>
      <AnimatePresence mode="wait">
        <motion.div
          key={screen}
          className="screen-stage"
          initial="initial"
          animate="animate"
          exit="exit"
          variants={screenVariants}
          transition={screenTransition}
        >
          {renderScreen()}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

const MAX_RECENT_ROOM_NAMES = 4;

function getRecentRoomsKey(userId) {
  return `finnival_recent_rooms_${userId || 'guest'}`;
}

function loadRecentRoomNames(userId) {
  try {
    const raw = localStorage.getItem(getRecentRoomsKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => typeof s === 'string' && s.trim().length > 0)
      .slice(0, MAX_RECENT_ROOM_NAMES);
  } catch (_) {
    return [];
  }
}

function saveRecentRoomName(userId, roomName) {
  const trimmed = String(roomName || '').trim();
  if (!trimmed) return [];
  const existing = loadRecentRoomNames(userId);
  const next = [
    trimmed,
    ...existing.filter((item) => item.toLowerCase() !== trimmed.toLowerCase())
  ].slice(0, MAX_RECENT_ROOM_NAMES);
  try {
    localStorage.setItem(getRecentRoomsKey(userId), JSON.stringify(next));
  } catch (_) {
    // Ignore storage quota errors
  }
  return next;
}

function HomeExperience({ socket, setScreen, setPin, setPlayerId, setRoom, muted, onToggleMute, onSignOut, signingOut }) {
  const [view, setView] = useState('landing'); // 'landing' | 'join' | 'host' | 'how-to-play' | 'privacy' | 'terms'
  const [name, setName] = useState('');
  const [gameName, setGameName] = useState('');
  const [joinPin, setJoinPin] = useState('');
  const [hostError, setHostError] = useState(null);
  const [joinError, setJoinError] = useState(null);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [avatar, setAvatar] = useState(DEFAULT_AVATAR_ID);
  const [recentRoomNames, setRecentRoomNames] = useState([]);
  const { authEnabled, isLoaded, isSignedIn, hasAuthCookie, userId, getToken, openSignIn, openSignUp } = useAppAuth();

  useEffect(() => {
    startHomeMusic();
    return () => stopHomeMusic();
  }, []);

  useEffect(() => {
    setHostError(null);
    setCreatingRoom(false);
    setRecentRoomNames(loadRecentRoomNames(userId));
  }, [isSignedIn, userId]);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const pinParam = params.get('pin');
      if (pinParam && /^\d{6}$/.test(pinParam.trim())) {
        setJoinPin(pinParam.trim());
        setView('join');
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, document.title, cleanUrl);
      }
    } catch (e) {}
  }, []);

  const navigate = (nextView) => {
    setHostError(null);
    setJoinError(null);
    setView(nextView);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToSection = (sectionId) => {
    const doScroll = () => {
      const el = document.getElementById(sectionId);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    if (view !== 'landing') {
      setView('landing');
      setTimeout(doScroll, 120);
    } else {
      doScroll();
    }
  };

  const handleSelectMascotJoin = (avatarId) => {
    setAvatar(avatarId);
    navigate('join');
  };

  const handleCreate = async () => {
    if (!gameName.trim() || creatingRoom) return;
    playUiClick();
    setHostError(null);
    setCreatingRoom(true);
    try {
      const authToken = authEnabled ? await getToken() : null;
      socket.emit('createRoom', { gameName, authToken }, (res) => {
        setCreatingRoom(false);
        if (res?.ok) {
          playGameStart();
          setRecentRoomNames(saveRecentRoomName(userId, gameName));
          sessionStorage.setItem('finnival-pin', res.pin);
          if (res.sessionToken) sessionStorage.setItem('finnival-sessionToken', res.sessionToken);
          sessionStorage.setItem('finnival-playerId', socket.id);
          sessionStorage.setItem('finnival-role', 'host');
          setPlayerId(socket.id);
          setPin(res.pin);
          if (typeof setRoom === 'function' && res.snapshot) setRoom(res.snapshot);
          setScreen('lobby');
        } else if (res?.authRequired && !authEnabled) {
          playWrong();
          setHostError('Server requires Clerk login. Configure REACT_APP_CLERK_PUBLISHABLE_KEY in client/.env.');
        } else {
          playWrong();
          setHostError(res?.message || 'Could not create room right now.');
        }
      });
    } catch (e) {
      setCreatingRoom(false);
      playWrong();
      setHostError('Could not create room right now.');
    }
  };

  const handleJoin = () => {
    if (!name.trim() || joinPin.length !== 6) return;
    playUiClick();
    setJoinError(null);
    socket.emit('joinRoom', { pin: joinPin, playerName: name, avatar }, (res) => {
      if (res?.ok) {
        playJoin();
        sessionStorage.setItem('finnival-pin', res.pin);
        if (res.sessionToken) sessionStorage.setItem('finnival-sessionToken', res.sessionToken);
        sessionStorage.setItem('finnival-playerId', socket.id);
        sessionStorage.setItem('finnival-role', 'player');
        setPlayerId(socket.id);
        setPin(res.pin);
        if (typeof setRoom === 'function' && res.snapshot) setRoom(res.snapshot);
        setScreen('lobby');
      } else {
        playWrong();
        setJoinError(res?.message || 'Could not join that lobby.');
      }
    });
  };

  const userLikelySignedIn = isSignedIn || (!isLoaded && hasAuthCookie);
  const needsHostLogin = authEnabled && !userLikelySignedIn;

  return (
    <div className="fn-shell">
      <HomeNavbar
        view={view}
        onNavigate={navigate}
        onScrollToSection={scrollToSection}
        muted={muted}
        onToggleMute={onToggleMute}
        onSignOut={onSignOut}
        signingOut={signingOut}
      />

      <AnimatePresence mode="wait">
        {view === 'landing' && (
          <motion.div
            key="view-landing"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <LandingView
              onNavigate={navigate}
              onSelectMascotJoin={handleSelectMascotJoin}
              onScrollToSection={scrollToSection}
            />
          </motion.div>
        )}

        {view === 'join' && (
          <motion.div
            key="view-join"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.22 }}
          >
            <JoinGameView
              joinPin={joinPin}
              setJoinPin={setJoinPin}
              name={name}
              setName={setName}
              avatar={avatar}
              setAvatar={setAvatar}
              joinError={joinError}
              setJoinError={setJoinError}
              onJoin={handleJoin}
              onBack={() => navigate('landing')}
            />
          </motion.div>
        )}

        {view === 'host' && (
          <motion.div
            key="view-host"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.22 }}
          >
            <HostGameView
              gameName={gameName}
              setGameName={setGameName}
              creatingRoom={creatingRoom}
              hostError={hostError}
              needsHostLogin={needsHostLogin}
              recentRoomNames={recentRoomNames}
              onCreate={handleCreate}
              onBack={() => navigate('landing')}
              openSignIn={openSignIn}
              openSignUp={openSignUp}
            />
          </motion.div>
        )}

        {(view === 'how-to-play' || view === 'privacy' || view === 'terms') && (
          <motion.div
            key={`view-${view}`}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.22 }}
          >
            <InfoPageView page={view} onBack={() => navigate('landing')} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;
