import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatHeading } from './NewChatHeading';

describe('NewChatHeading (IDX-1178 E1)', () => {
  it('names the project when the new chat has one', () => {
    renderWithIdx(<NewChatHeading project={makeProject({ id: 'p1', name: 'Billing', kind: 'repo' })} />);
    expect(screen.getByTestId('new-chat-heading')).toHaveTextContent('What should we work on in Billing?');
  });
  it('says today with no project', () => {
    renderWithIdx(<NewChatHeading project={undefined} />);
    expect(screen.getByTestId('new-chat-heading')).toHaveTextContent('What should we work on today?');
  });
});
