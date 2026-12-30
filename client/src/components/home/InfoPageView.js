import React from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, BookOpen, ShieldCheck, FileText, Sparkles, Zap, Hash, Trophy } from 'lucide-react';
import { playUiClick } from '../../utils/sound';

function InfoPageView({ page, onBack }) {
  const isGuide = page === 'how-to-play';
  const isPrivacy = page === 'privacy';

  const headerIcon = isGuide
    ? <BookOpen size={20} strokeWidth={2.5} />
    : isPrivacy
      ? <ShieldCheck size={20} strokeWidth={2.5} />
      : <FileText size={20} strokeWidth={2.5} />;

  const title = isGuide
    ? 'How to Play Finnival'
    : isPrivacy
      ? 'Privacy Policy'
      : 'Terms of Service';

  const mascot = isGuide
    ? '/avatars/apsara.jpg'
    : isPrivacy
      ? '/avatars/naga.jpg'
      : '/avatars/singha.jpg';

  return (
    <div className="fn-subpage">
      <div className="fn-container fn-info-wrap">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            playUiClick();
            onBack();
          }}
          style={{ marginBottom: 20, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 16px', fontSize: '0.9rem' }}
        >
          <ArrowLeft size={16} strokeWidth={2.6} /> Back Home
        </button>

        <motion.div
          className="card fn-info-card"
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
        >
          <div className="fn-info-head">
            <div className="fn-info-mascot fn-anim-float">
              <img src={mascot} alt="" width={72} height={72} decoding="async" />
            </div>
            <div>
              <div className="fn-tag-pill" style={{ marginBottom: 8 }}>
                {headerIcon}
                <span>{isGuide ? 'Quick Guide' : 'Legal'}</span>
              </div>
              <h1 style={{ fontSize: '2rem', margin: 0 }}>{title}</h1>
            </div>
          </div>

          {isGuide && (
            <div className="fn-info-body">
              <section>
                <h3><Sparkles size={17} /> 1. Host &amp; Build Your Quiz</h3>
                <p>Sign in to host a room and get a 6-digit PIN. Build up to 30 questions from a topic, PDF, DOCX, PPTX, or slide photos—or add and edit questions manually with custom or searchable images.</p>
              </section>
              <section>
                <h3><Hash size={17} /> 2. Players Join in Seconds</h3>
                <p>Share the 6-digit PIN or QR code. Players need no account—just type the PIN on the arcade keypad, pick a Cambodian folklore guardian avatar, and enter a nickname.</p>
              </section>
              <section>
                <h3><Zap size={17} /> 3. Pick a Folklore Power</h3>
                <p>Before Question 1 starts, each player locks in one tactical power: <strong>Blackout</strong> (Yeak), <strong>Heist</strong> (Singha), <strong>Oracle</strong> (Apsara), <strong>Deep Freeze</strong> (Neak), or <strong>Scramble</strong> (Hanuman).</p>
              </section>
              <section>
                <h3><Trophy size={17} /> 4. Battle &amp; Claim the Podium</h3>
                <p>Answer fast to build streaks across Multiple Choice, Short Answer (typo-tolerant!), Number Sliders, and Match Pairs. The host controls Double Points, Pause, Skip, and Play Again from the podium.</p>
              </section>
            </div>
          )}

          {isPrivacy && (
            <div className="fn-info-body">
              <section>
                <h3>1. Information We Collect</h3>
                <p>Hosts who sign in provide basic account details managed securely by Clerk. Players joining with a PIN only provide a temporary nickname and chosen avatar for the duration of the live game room.</p>
              </section>
              <section>
                <h3>2. Quiz Content &amp; Attachments</h3>
                <p>Saved quiz packs and uploaded question images are stored in our database so hosts can reuse them across sessions. Reference documents or photos attached during quiz generation are processed in memory only to create questions and are not permanently stored.</p>
              </section>
              <section>
                <h3>3. Cookies &amp; Local Preferences</h3>
                <p>We use local browser storage solely to remember your sound mute settings and reconnect you cleanly if your browser refreshes mid-game.</p>
              </section>
            </div>
          )}

          {!isGuide && !isPrivacy && (
            <div className="fn-info-body">
              <section>
                <h3>1. Acceptable Use</h3>
                <p>Use Finnival respectfully for classrooms, friends, and events. Do not upload harmful, illegal, or abusive content into quiz questions, nicknames, or lobby chat.</p>
              </section>
              <section>
                <h3>2. Auto-Generated Questions</h3>
                <p>Automatic quiz generation helps hosts save time, but hosts remain responsible for reviewing generated questions and answers before starting a game.</p>
              </section>
              <section>
                <h3>3. Availability</h3>
                <p>Live game rooms run in real time and may reset if the server restarts. Finnival is provided as-is without warranty.</p>
              </section>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}

export default InfoPageView;
