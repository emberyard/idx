import type { UserEvent } from '@testing-library/user-event';
import { screen } from '@testing-library/react';

const CARD = '[data-recap-card],[data-reply-card],[data-stop-card],[data-permission-card]';

export async function flipChatsTwentyTimes(user: UserEvent, otherMarker: (open: 'a' | 'b') => string, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    await user.click(screen.getByRole('button', { name: 'flip' }));
    const open = document.querySelector('[data-open-chat]')?.getAttribute('data-open-chat') as 'a' | 'b';
    expectOpen(open, otherMarker(open));
  }
}

function expectOpen(open: string, foreign: string): void {
  for (const el of document.querySelectorAll(CARD)) {
    const owned = el.getAttribute('data-recap-card') ?? el.getAttribute('data-reply-card') ?? el.getAttribute('data-stop-card') ?? el.getAttribute('data-permission-card');
    if (owned !== null && owned !== open) throw new Error(`card ${owned} painted in chat ${open}`);
  }
  if (foreign && document.body.textContent?.includes(foreign)) throw new Error(`chat text “${foreign}” painted in chat ${open}`);
}
