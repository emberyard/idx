import type { ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { USE_ANYWHERE, UseAnywhereView, type UseAnywhereOffer } from '../src/settings/UseAnywhere';

const meta = { title: 'Screens/Use anywhere' } satisfies Meta;
export default meta;
type Story = StoryObj;

const matrix = Array.from({ length: 21 }, (_, y) => Array.from({ length: 21 }, (_, x) => (x + y) % 3 !== 0 || (x < 7 && y < 7)));
const device = { id: 'd1', name: "Rahul's iPhone", kind: 'native' as const, added: '2 hours ago', seen: '4 minutes ago' };
const waiting: UseAnywhereOffer = { matrix, minutesLeft: 4, words: null, locked: false };

function frame(node: ReactNode) {
  return <div className="bg-background p-6 text-foreground" data-lab-scene="use-anywhere" style={{ width: 720 }}>{node}</div>;
}

export const Off: Story = { render: () => frame(<UseAnywhereView labOn enabled={false} />) };
export const NoRelayAddress: Story = { render: () => frame(<UseAnywhereView labOn enabled relayUrl="" detailsOpen />) };
export const RelayUnreachable: Story = { render: () => frame(<UseAnywhereView labOn enabled relayUrl="wss://relay.example" relayLine={USE_ANYWHERE.down} detailsOpen />) };
export const WaitingForPhone: Story = { render: () => frame(<UseAnywhereView labOn enabled relayUrl="wss://relay.example" relayLine={USE_ANYWHERE.looking} offer={waiting} detailsOpen />) };
export const Paired: Story = { render: () => frame(<UseAnywhereView labOn enabled relayUrl="wss://relay.example" relayLine={USE_ANYWHERE.reachable} devices={[device]} detailsOpen />) };
export const RelayAddressRefused: Story = {
  render: () => frame(<UseAnywhereView labOn enabled relayUrl="http://relay.example" relayError="The relay address must be an https or wss address." detailsOpen />),
};
