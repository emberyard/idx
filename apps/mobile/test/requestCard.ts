import { act, fireEvent, screen } from '@testing-library/react-native';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';

/** Not a test: what the iPhone measures by itself, said by hand, because nothing is laid out here. */
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });

/** The room between the chat's header and its message box. */
export const roomIs = (height: number): Promise<void> => act(async () => { fireEvent(screen.getByTestId('chat-room'), 'layout', layout(height)); }) as unknown as Promise<void>;
/** The request card as it stands: its middle is `middle` high. */
export const cardIs = (middle: number): Promise<void> => act(async () => {
  fireEvent(screen.getByTestId('permission-head'), 'layout', layout(26));
  fireEvent(screen.getByTestId('permission-scroll'), 'contentSizeChange', 360, middle);
  fireEvent(screen.getByTestId('permission-foot'), 'layout', layout(48));
}) as unknown as Promise<void>;
/** The Answer sheet has drawn its buttons, and all of the request is above them. */
export const readWhole = (): Promise<void> => act(async () => {
  const note = screen.queryByTestId('answer-read-all');
  if (note) fireEvent(note, 'layout', layout(90));
  fireEvent(screen.getByTestId('answer-scroll'), 'layout', layout(200));
  fireEvent(screen.getByTestId('answer-scroll'), 'contentSizeChange', 360, 200);
}) as unknown as Promise<void>;
/** Hold to allow, for `ms`. */
export const holdFor = async (ms: number): Promise<void> => {
  await act(async () => { fireEvent(screen.getByTestId('answer-allow'), 'pressIn', { nativeEvent: {} }); });
  await act(async () => { await new Promise<void>((r) => { setTimeout(r, ms); }); });
  await act(async () => { const b = screen.queryByTestId('answer-allow'); if (b) fireEvent(b, 'pressOut', { nativeEvent: {} }); });
};
export const HOLD = PHONE_NATIVE.holdMs + 200;
