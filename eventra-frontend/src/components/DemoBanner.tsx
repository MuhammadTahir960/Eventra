// On every screen, so it sits outside the router: a direct link or a crash
// shows it too. Pages that fill the window size themselves by --app-height.
export function DemoBanner() {
  return (
    <aside
      aria-label="About this site"
      className="gutter ink-panel sticky top-[env(safe-area-inset-top,0px)] z-31 flex min-h-(--demo-banner) items-center justify-center border-b text-center text-body leading-5 max-[359px]:text-caption"
    >
      <p>
        <strong className="font-semibold text-flame">Demo project.</strong> No
        real events or payments.
      </p>
    </aside>
  )
}
