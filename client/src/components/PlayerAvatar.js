import React, { useState } from 'react';
import { Crown, Mic, User } from 'lucide-react';
import { getAvatarMeta } from '../utils/avatars';

function PlayerAvatar({ avatar, name = '', size = 40, borderWidth = 2.5, style = {}, className = '' }) {
  const [imgError, setImgError] = useState(false);
  const meta = getAvatarMeta(avatar);

  if (meta && !imgError) {
    return (
      <img
        src={meta.image}
        alt={name || meta.name}
        width={size}
        height={size}
        decoding="async"
        onError={() => setImgError(true)}
        className={className}
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          objectFit: 'cover',
          border: `${borderWidth}px solid var(--indigo-deep)`,
          background: meta.tint,
          display: 'inline-block',
          verticalAlign: 'middle',
          flexShrink: 0,
          ...style
        }}
      />
    );
  }

  // Graceful fallback for host markers or legacy sessions
  if (avatar === '🎙️') {
    return (
      <span
        className={className}
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          background: 'var(--amber-tint)',
          border: `${borderWidth}px solid var(--indigo-deep)`,
          color: 'var(--indigo-deep)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          verticalAlign: 'middle',
          flexShrink: 0,
          ...style
        }}
      >
        <Mic size={Math.round(size * 0.52)} strokeWidth={2.5} />
      </span>
    );
  }

  if (avatar === '👑') {
    return (
      <span
        className={className}
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          background: 'var(--amber)',
          border: `${borderWidth}px solid var(--indigo-deep)`,
          color: 'var(--indigo-deep)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          verticalAlign: 'middle',
          flexShrink: 0,
          ...style
        }}
      >
        <Crown size={Math.round(size * 0.52)} strokeWidth={2.5} />
      </span>
    );
  }

  if (avatar && typeof avatar === 'string' && !meta && avatar.length <= 4) {
    return (
      <span
        className={className}
        style={{
          fontSize: Math.round(size * 0.72),
          lineHeight: 1,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          verticalAlign: 'middle',
          flexShrink: 0,
          ...style
        }}
      >
        {avatar}
      </span>
    );
  }

  return (
    <span
      className={className}
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: 'var(--plum-tint)',
        border: `${borderWidth}px solid var(--indigo-deep)`,
        color: 'var(--indigo)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        verticalAlign: 'middle',
        flexShrink: 0,
        ...style
      }}
    >
      <User size={Math.round(size * 0.52)} strokeWidth={2.5} />
    </span>
  );
}

export default PlayerAvatar;
