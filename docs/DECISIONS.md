# Decisions

## Settings is a page in the main area

Checked the installed Claude desktop app and the Codex app in /Applications.

Claude opens Settings as a full page in the main area. The chat list stays in the sidebar. The settings list sits on the left of that page and the chosen section fills the rest. It is not a small card floating over the chat.

Codex does the same. The gear opens Settings in the main area, with the sidebar still there, and the section list beside the settings themselves.

This app follows that. Settings fills the main column beside the sidebar. It is not a fixed-size modal, and it does not cover the sidebar. The section list stays on the left of the page. The section scrolls inside the page. A fade at the bottom shows when more content sits past the edge, and the scrollbar keeps a stable gutter so the cards do not jump sideways.

A modal scrim is for a real modal. The command palette is one, so the window behind it dims with the shared backdrop. A popover is not a modal. It hangs from the control that opened it and flips when it would leave the window. Chat options opens upward from its chip in the message box.

Inbox, Activity and Projects share one centred column. The column is the reading width on a normal window and wider on a large window. Each page puts its name in that column, at the same inset.
