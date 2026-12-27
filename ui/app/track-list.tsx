import type { HTMLAttributes, ReactNode } from 'react'

// One look for every song list (Coming up, Spotify recent tracks, Muted): a
// panel with a heading, an optional note and a list showing exactly five rows,
// scrolling for more. Each row has a cover, the title over a subtitle, and the
// pane's own buttons on the right.

export function TrackPanel(props: {
  title: string
  // Beside the title, e.g. "3 songs".
  count?: ReactNode
  note?: ReactNode
  // Status lines between the heading and the list.
  status?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={['track-panel', props.className].filter(Boolean).join(' ')}>
      <div className="heading">
        <h3>{props.title}</h3>
        {props.count !== undefined && <small>{props.count}</small>}
      </div>
      {props.note && <small className="track-panel-note">{props.note}</small>}
      {props.status}
      <div className="track-panel-rows">{props.children}</div>
    </section>
  )
}

export function TrackRow({
  title,
  subtitle,
  artUrl,
  lead,
  meta,
  actions,
  className,
  ...rest
}: {
  title: ReactNode
  subtitle?: ReactNode
  artUrl?: string | null
  // Before the cover, e.g. a drag handle.
  lead?: ReactNode
  // After the title, e.g. the genre.
  meta?: ReactNode
  // The pane's buttons.
  actions?: ReactNode
} & Omit<HTMLAttributes<HTMLDivElement>, 'title'>) {
  return (
    <div className={['track', className].filter(Boolean).join(' ')} {...rest}>
      {lead}
      {artUrl ? (
        <img className="track-art" src={artUrl} alt="" />
      ) : (
        <i className="track-art" aria-hidden="true" />
      )}
      <span>
        {title}
        {subtitle !== undefined && <small>{subtitle}</small>}
      </span>
      {meta}
      {actions}
    </div>
  )
}

// A round icon button with a tooltip, as used in every list.
export function IconButton(props: {
  label: string
  tip: string
  onClick: () => void
  disabled?: boolean
  className?: string
  // A toggle (such as Like): on or off, announced as pressed.
  pressed?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={['icon-btn', props.className].filter(Boolean).join(' ')}
      aria-label={props.label}
      aria-pressed={props.pressed}
      data-tip={props.tip}
      disabled={props.disabled}
      onClick={(e) => {
        e.stopPropagation()
        props.onClick()
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {props.children}
      </svg>
    </button>
  )
}

export const icons = {
  muteSong: (
    <>
      <path d="M9 18V5l11-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="16" r="3" />
      <path d="M3 3l18 18" />
    </>
  ),
  muteArtist: (
    <>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8" />
      <path d="M3 3l18 18" />
    </>
  ),
  remove: <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" />,
  play: <path d="M8 5v14l11-7z" />,
  // A thumbs up: an outline until liked, then filled (see .icon-btn.like).
  like: (
    <>
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
    </>
  ),
  addToQueue: <path d="M12 5v14M5 12h14" />,
  removeFromQueue: <path d="M5 12h14" />,
  // Off the mute list: the note or microphone again, without the strike.
  unmuteSong: (
    <>
      <path d="M9 18V5l11-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="16" r="3" />
    </>
  ),
  unmuteArtist: (
    <>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8" />
    </>
  ),
}
