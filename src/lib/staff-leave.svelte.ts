// Lets a staff page with unsaved edits (Settings) intercept leaving it.
// The page registers `confirm` (shows "Discard changes?"); the staff layout asks it before a
// manual Exit and skips it for the idle exit (which discards). `bypass` lets the one navigation
// that follows a confirmed discard through the page's beforeNavigate guard.
// `keepAwake` (set by the Machine page while a motor test run is going) holds off the idle exit.
class StaffLeave {
	confirm: (() => Promise<boolean>) | null = null;
	bypass = false;
	keepAwake = false;
}

export const staffLeave = new StaffLeave();
