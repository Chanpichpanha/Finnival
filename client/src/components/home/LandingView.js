import React from 'react';
import { motion } from 'framer-motion';
import {
  Sparkles,
  Hash,
  PlusCircle,
  FileText,
  Layers,
  ArrowRight,
  CheckCircle2,
  Sliders,
  Link2,
  MessageSquareText
} from 'lucide-react';
import { FOLKLORE_AVATARS } from '../../utils/avatars';
import { playUiClick, playMascotChime } from '../../utils/sound';

const POWER_SHOWCASE = FOLKLORE_AVATARS.filter((a) => a.powerId);

const FEATURE_ROWS = [
  {
    num: '01',
    title: 'Instant Quiz Builder',
    desc: 'Upload slides, docs, or photos to build a quiz in seconds.',
    visual: 'ai'
  },
  {
    num: '02',
    title: '4 Play Modes',
    desc: 'Multiple Choice, Short Answer, Sliders, and Match Pairs in one room.',
    visual: 'modes'
  },
  {
    num: '03',
    title: 'Live Podium',
    desc: 'Real-time leaderboard, 2× Point rounds, and instant replays.',
    visual: 'podium'
  }
];

function FeaturePreviewCard({ kind }) {
  if (kind === 'ai') {
    return (
      <div className="fn-preview-card fn-preview-ai">
        <div className="fn-preview-chip">
          <FileText size={17} strokeWidth={2.5} />
          <span>Lecture_Slides.pdf</span>
          <CheckCircle2 size={16} color="#16A34A" strokeWidth={2.8} />
        </div>
        <div className="fn-preview-arrow">
          <Sparkles size={17} />
          <span>30 Questions Ready</span>
        </div>
        <div className="fn-preview-q-stack">
          <div className="fn-preview-q-pill is-orange">Multiple Choice</div>
          <div className="fn-preview-q-pill is-amber">Short Answer</div>
          <div className="fn-preview-q-pill is-plum">Match Pairs</div>
        </div>
      </div>
    );
  }
  if (kind === 'modes') {
    return (
      <div className="fn-preview-card fn-preview-modes">
        <div className="fn-mode-tile is-orange"><Layers size={18} /> Multiple Choice</div>
        <div className="fn-mode-tile is-plum"><MessageSquareText size={18} /> Short Answer</div>
        <div className="fn-mode-tile is-amber"><Sliders size={18} /> Number Slider</div>
        <div className="fn-mode-tile is-teal"><Link2 size={18} /> Match Pairs</div>
      </div>
    );
  }
  return (
    <div className="fn-preview-card fn-preview-podium">
      <div className="fn-mini-podium">
        <div className="fn-podium-col col-2">
          <img src="/avatars/naga.jpg" alt="Neak" />
          <div className="fn-podium-bar">2</div>
        </div>
        <div className="fn-podium-col col-1">
          <img src="/avatars/hanuman.jpg" alt="Hanuman" />
          <div className="fn-podium-bar">1</div>
        </div>
        <div className="fn-podium-col col-3">
          <img src="/avatars/apsara.jpg" alt="Apsara" />
          <div className="fn-podium-bar">3</div>
        </div>
      </div>
    </div>
  );
}

function LandingView({ onNavigate, onSelectMascotJoin, onScrollToSection }) {
  return (
    <div className="fn-landing">
      {/* HERO */}
      <section className="fn-hero">
        <div className="fn-container fn-hero-grid">
          <motion.div
            className="fn-hero-copy"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
          >
            <h1 className="fn-hero-title">
              Turn Any Lecture Into a <span className="fn-accent-text">Live Quiz Battle</span>
            </h1>
            <p className="fn-hero-sub">
              Upload slides or docs. Share a PIN. Play live.
            </p>
            <div className="fn-hero-ctas">
              <motion.button
                type="button"
                className="btn btn-success fn-hero-btn"
                onClick={() => {
                  playUiClick();
                  onNavigate('join');
                }}
                whileHover={{ scale: 1.04, y: -3 }}
                whileTap={{ scale: 0.96 }}
              >
                <Hash size={19} strokeWidth={2.8} /> Join with PIN
              </motion.button>
              <motion.button
                type="button"
                className="btn btn-primary fn-hero-btn"
                onClick={() => {
                  playUiClick();
                  onNavigate('host');
                }}
                whileHover={{ scale: 1.04, y: -3 }}
                whileTap={{ scale: 0.96 }}
              >
                <PlusCircle size={19} strokeWidth={2.5} /> Host a Quiz
              </motion.button>
            </div>
          </motion.div>

          <motion.div
            className="fn-hero-art-wrap"
            initial={{ opacity: 0, scale: 0.94, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.08 }}
          >
            <motion.button
              type="button"
              className="fn-hero-chhmar-btn"
              onClick={() => playMascotChime(7)}
              whileHover={{ scale: 1.04, y: -4 }}
              whileTap={{ scale: 0.95 }}
              aria-label="Chhmar the Finnival lantern cat mascot"
            >
              <span className="fn-hero-chhmar-glow" aria-hidden="true" />
              <img
                src="/mascots/chhmar-hero.webp"
                alt="Chhmar waving with a glowing lantern"
                className="fn-hero-chhmar-img"
              />
            </motion.button>
          </motion.div>
        </div>
      </section>

      {/* POWERS SHOWCASE */}
      <section id="powers" className="fn-section fn-section-alt">
        <div className="fn-container">
          <div className="fn-section-center-head">
            <h2 className="fn-section-title">5 Guardian Powers</h2>
            <p className="fn-section-desc fn-center-desc">
              Pick one before the round starts.
            </p>
          </div>

          <div className="fn-power-cards">
            {POWER_SHOWCASE.map((m, idx) => (
              <motion.button
                key={m.id}
                type="button"
                className="fn-power-card"
                style={{ '--card-accent': m.accent }}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ delay: idx * 0.05, duration: 0.35 }}
                whileHover={{ y: -6, scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => {
                  playMascotChime(idx);
                  onSelectMascotJoin(m.id);
                }}
              >
                <div className="fn-power-card-top">
                  <img src={m.image} alt={m.name} className="fn-power-card-img" />
                </div>
                <div className="fn-power-card-body">
                  <div className="fn-power-card-name">{m.powerName}</div>
                  <div className="fn-power-card-mascot">{m.name}</div>
                  <p className="fn-power-card-desc">{m.powerDesc}</p>
                </div>
              </motion.button>
            ))}
          </div>

          <div className="fn-section-cta-wrap">
            <button
              type="button"
              className="btn btn-primary fn-inline-cta"
              onClick={() => {
                playUiClick();
                onNavigate('how-to-play');
              }}
            >
              How to Play <ArrowRight size={17} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </section>

      {/* NUMBERED FEATURE WALKTHROUGH */}
      <section id="features" className="fn-section">
        <div className="fn-container">
          <div className="fn-section-center-head">
            <h2 className="fn-section-title">Built for Live Play</h2>
          </div>
          <div className="fn-feature-list">
            {FEATURE_ROWS.map((row, idx) => (
              <motion.div
                key={row.num}
                className={`fn-feature-row ${idx % 2 === 1 ? 'is-reverse' : ''}`}
                initial={{ opacity: 0, y: 22 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.4 }}
              >
                <div className="fn-feature-text">
                  <div className="fn-feature-num">{row.num}</div>
                  <h3>{row.title}</h3>
                  <p>{row.desc}</p>
                </div>
                <div className="fn-feature-visual">
                  <FeaturePreviewCard kind={row.visual} />
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* MEET THE CAMBODIAN FOLKLORE CAST */}
      <section id="mascots" className="fn-section fn-section-alt">
        <div className="fn-container">
          <div className="fn-section-center-head">
            <h2 className="fn-section-title">Choose Your Mascot</h2>
          </div>
          <div className="fn-mascot-grid">
            {FOLKLORE_AVATARS.map((m, idx) => (
              <motion.button
                key={m.id}
                type="button"
                className="fn-mascot-tile"
                style={{ '--card-accent': m.accent }}
                whileHover={{ y: -5, scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => {
                  playMascotChime(idx);
                  onSelectMascotJoin(m.id);
                }}
              >
                <img src={m.image} alt={m.name} />
                <div className="fn-mascot-name">{m.name}</div>
                <div className="fn-mascot-khmer">{m.khmer}</div>
              </motion.button>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="fn-final-cta">
        <div className="fn-container fn-final-cta-inner">
          <h2 className="fn-final-title">Ready to Play?</h2>
          <div className="fn-hero-ctas" style={{ justifyContent: 'center' }}>
            <motion.button
              type="button"
              className="btn btn-primary fn-hero-btn"
              onClick={() => {
                playUiClick();
                onNavigate('host');
              }}
              whileHover={{ scale: 1.04, y: -3 }}
              whileTap={{ scale: 0.96 }}
            >
              <PlusCircle size={19} strokeWidth={2.5} /> Host Free Quiz
            </motion.button>
            <motion.button
              type="button"
              className="btn btn-success fn-hero-btn"
              onClick={() => {
                playUiClick();
                onNavigate('join');
              }}
              whileHover={{ scale: 1.04, y: -3 }}
              whileTap={{ scale: 0.96 }}
            >
              <Hash size={19} strokeWidth={2.8} /> Join with PIN
            </motion.button>
          </div>
        </div>
      </section>

      {/* PANORAMIC FULL CAST LINEUP */}
      <div className="fn-squad-banner">
        <img src="/mascots/footer-squad.webp" alt="All eight Finnival folklore mascots cheering together" />
      </div>

      {/* FOOTER */}
      <footer className="fn-footer">
        <div className="fn-container fn-footer-grid">
          <div>
            <div className="fn-brand" style={{ marginBottom: 12 }}>
              <img src="/logo.png" alt="" className="fn-brand-logo" />
              <span className="fn-brand-word">FINNIVAL</span>
            </div>
            <p className="fn-footer-blurb">
              Live multiplayer quizzes with Cambodian folklore powers.
            </p>
          </div>

          <div>
            <h4>Product</h4>
            <button type="button" onClick={() => { playUiClick(); onNavigate('host'); }}>Host Quiz</button>
            <button type="button" onClick={() => { playUiClick(); onNavigate('join'); }}>Join Game</button>
            <button type="button" onClick={() => { playUiClick(); onScrollToSection('features'); }}>Features</button>
            <button type="button" onClick={() => { playUiClick(); onScrollToSection('powers'); }}>Powers</button>
          </div>

          <div>
            <h4>Info</h4>
            <button type="button" onClick={() => { playUiClick(); onNavigate('how-to-play'); }}>How to Play</button>
            <button type="button" onClick={() => { playUiClick(); onNavigate('privacy'); }}>Privacy Policy</button>
            <button type="button" onClick={() => { playUiClick(); onNavigate('terms'); }}>Terms of Service</button>
          </div>
        </div>
        <div className="fn-footer-bottom">
          <span>© 2026 Finnival • Music: HitCtrl, Kevin MacLeod, Mixkit</span>
        </div>
      </footer>
    </div>
  );
}

export default LandingView;
