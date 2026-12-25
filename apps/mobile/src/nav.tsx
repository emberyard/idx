import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { DarkTheme, DefaultTheme, NavigationContainer, StackActions, createNavigationContainerRef, type Theme as NavTheme } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackNavigationOptions } from '@react-navigation/native-stack';
import type { Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { keepTab, lastTab } from './lastTab';
import { setNavDrivers, useApp, type Route } from './store';
import { ChangesScreen } from './screens/Changes';
import { ChatV2 } from './screens/ChatV2';
import { NewChatScreen } from './screens/NewChat';
import { ChatsScreen, ProjectScreen } from './screens/Chats';
import { SettingsScreen } from './screens/Settings';
import { WorkScreen } from './screens/Work';
import { HIT, useReduceMotion, useTheme } from './theme';

/** Stack param list. `root` is the Inbox; the other two tabs and every page stand on it. */
export type PhoneParams = {
  root: undefined;
  chats: undefined;
  chat: { id: string; at?: { id: string; ts: number } };
  project: { id: string };
  'new-chat': { projectId?: string | null };
  changes: { id: string; summaryId: string; path?: string };
  settings: undefined;
};

export const navigationRef = createNavigationContainerRef<PhoneParams>();

const Conn = createContext<Connection | null>(null);
function useConn(): Connection {
  const conn = useContext(Conn);
  if (!conn) throw new Error('Phone navigation is mounted without a connection');
  return conn;
}

function routeOf(name: string, params: Partial<PhoneParams[keyof PhoneParams]> | undefined): Route {
  const p = params as { id?: string; projectId?: string | null; summaryId?: string; path?: string; at?: { id: string; ts: number } } | undefined;
  if (name === 'chat' && p?.id) return { name: 'chat', id: p.id, ...(p.at ? { at: p.at } : {}) };
  if (name === 'chats') return { name: 'chats' };
  if (name === 'project' && p?.id) return { name: 'project', id: p.id };
  if (name === 'new-chat') return p?.projectId !== undefined ? { name: 'new-chat', projectId: p.projectId } : { name: 'new-chat' };
  if (name === 'changes' && p?.id && p.summaryId) return { name: 'changes', id: p.id, summaryId: p.summaryId, ...(p.path ? { path: p.path } : {}) };
  if (name === 'settings') return { name: 'settings' };
  return { name: 'inbox' };
}

function paramsOf(route: Route): { name: keyof PhoneParams; params?: PhoneParams[keyof PhoneParams] } {
  switch (route.name) {
    case 'chat': return { name: 'chat', params: { id: route.id, ...(route.at ? { at: route.at } : {}) } };
    case 'chats': return { name: 'chats' };
    case 'project': return { name: 'project', params: { id: route.id } };
    case 'new-chat': return { name: 'new-chat', params: route.projectId !== undefined ? { projectId: route.projectId } : {} };
    case 'changes': return { name: 'changes', params: { id: route.id, summaryId: route.summaryId, ...(route.path ? { path: route.path } : {}) } };
    case 'settings': return { name: 'settings' };
    default: return { name: 'root' };
  }
}

/** A tab changes at once, has no back button and no back swipe: the tab bar is the way. */
const TAB: NativeStackNavigationOptions = { animation: 'none', headerBackVisible: false, gestureEnabled: false };
/** From this iOS version the system draws its own edge effect under a see-through bar. */
const GLASS_IOS = 26;
/** How far from the left edge a back swipe may start. */
const BACK_SWIPE_PT = HIT * 2;
const glass = (): boolean => Number.parseInt(String(Platform.Version), 10) >= GLASS_IOS;

/** The system header of the Inbox, of Chats and of a project: a large title that shrinks on scroll. */
export function largeOptions(title: string): NativeStackNavigationOptions {
  return {
    headerShown: true, headerLargeTitleEnabled: true, title, headerBackButtonDisplayMode: 'minimal', headerShadowVisible: false,
    // The large title only draws over a see-through bar (measured on the iOS 26 simulator); older systems need their own blur behind it.
    headerTransparent: true, headerStyle: { backgroundColor: 'transparent' }, ...(glass() ? null : { headerBlurEffect: 'systemChromeMaterial' as const }),
  };
}

/** ticket 1904: the Inbox's header: its title only (ticket 1943: the agent filter went). */
export function workOptions(): NativeStackNavigationOptions {
  return largeOptions(PHONE_WORK.copy.title);
}

/** Ticket 1942: Chats, with the system search field always in view. */
export function chatsOptions(): NativeStackNavigationOptions {
  return {
    ...largeOptions(GLOSSARY.chats), ...TAB,
    headerSearchBarOptions: {
      placeholder: PHONE_V2.copy.search.placeholder, placement: 'stacked', hideWhenScrolling: false, autoCapitalize: 'none',
      onChangeText: (e) => useApp.setState({ chatsQuery: e.nativeEvent.text }),
      onCancelButtonPress: () => useApp.setState({ chatsQuery: '' }),
    },
  };
}

/** A pushed page with the system's own back button and title. */
export function pushedOptions(title: string): NativeStackNavigationOptions {
  return { headerShown: true, title, headerBackButtonDisplayMode: 'minimal', headerShadowVisible: false };
}

/** Ticket 2020: the system's bars in the app's colours and light or dark. Without it search text is unreadable and the keyboard white on a dark page. */
export function useNavTheme(): NavTheme {
  const { c, name } = useTheme();
  return useMemo<NavTheme>(() => {
    const base = name === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, primary: c.accent, background: c.background, card: c.background, text: c['foreground-strong'], border: c.separator, notification: c.attn } };
  }, [c, name]);
}

const Stack = createNativeStackNavigator<PhoneParams>();

/**
 * The root: Work (ticket 1375, owner 23 Nov: "mobile home page should not be new chat"). What needs you, results to judge, what is running;
 * New chat is pushed on top of it from the field at its foot. The stack keeps it mounted, so back from a chat returns to the same scroll place.
 */
function RootScreen() {
  return <WorkScreen conn={useConn()} />;
}
function ChatsNav() {
  return <ChatsScreen conn={useConn()} />;
}
function ChatScreenNav({ route }: { route: { params: PhoneParams['chat'] } }) {
  return <ChatV2 id={route.params.id} at={route.params.at} conn={useConn()} />;
}
/** A project's page: its chats. */
function ProjectScreenNav({ route, navigation }: { route: { params: PhoneParams['project'] }; navigation: { setOptions: (o: NativeStackNavigationOptions) => void } }) {
  const name = useApp((s) => { const p = s.projects.find((x) => x.id === route.params.id); return p ? (p.quick ? GLOSSARY.chats : p.name) : ''; });
  useEffect(() => { navigation.setOptions({ title: name }); }, [navigation, name]);
  return <ProjectScreen conn={useConn()} projectId={route.params.id} />;
}
function NewChatNav({ route }: { route: { params: PhoneParams['new-chat'] } }) {
  return <NewChatScreen conn={useConn()} projectId={route.params.projectId} />;
}
function ChangesNav({ route }: { route: { params: PhoneParams['changes'] } }) {
  return <ChangesScreen conn={useConn()} id={route.params.id} summaryId={route.params.summaryId} path={route.params.path} />;
}
function SettingsNav() {
  const origin = useApp((s) => s.hosts?.[0]?.origin ?? '');
  return <SettingsScreen conn={useConn()} origin={origin} />;
}

/**
 * IDX-1185 PH-27: the system stack. Interactive back swipe, a large title on the lists, and the search bar.
 * Pushed screens keep their own bar (a chevron, no long back word) and the system pop gesture.
 */
export function PhoneNav({ conn }: { conn: Connection }) {
  const { c } = useTheme();
  const theme = useNavTheme();
  // Reduce Motion: pages and the New chat sheet cross-fade instead of sliding.
  const reduce = useReduceMotion();
  const screenOptions = useMemo<NativeStackNavigationOptions>(() => ({
    animation: reduce ? 'fade' : 'default',
    headerShown: false,
    gestureEnabled: true,
    // iOS 26 swipes back from anywhere on the page, and its old edge swipe never starts here (tried on the simulator). It is kept to the left side, because rows and the
    // review bar have swipes of their own. The distance is where the finger is once the swipe is known, a few frames after it touched. Older systems keep their edge swipe.
    fullScreenGestureEnabled: glass(),
    gestureResponseDistance: { end: BACK_SWIPE_PT },
    headerTintColor: c.foreground,
    headerStyle: { backgroundColor: c.background },
    headerTitleStyle: { color: c['foreground-strong'] },
    contentStyle: { backgroundColor: c.background },
  }), [c, reduce]);

  // Ticket 1942: the app opens on the tab used last, over the Inbox. The stack is told at mount, the store right after.
  const [start] = useState(lastTab);
  useEffect(() => {
    if (start !== 'inbox') useApp.setState({ route: { name: start }, history: [{ route: { name: 'inbox' }, tab: 'inbox' }] });
  }, [start]);

  useEffect(() => {
    setNavDrivers({
      go: (route) => {
        if (!navigationRef.isReady()) return false;
        const next = paramsOf(route);
        if (next.name === 'root') { navigationRef.navigate('root'); return true; }
        // Ticket 1899: another chat (or project) goes ON TOP, so Back returns to this one. A second tap finds it already there.
        const current = navigationRef.getCurrentRoute();
        const open = (current?.params as { id?: string } | undefined)?.id;
        const wanted = (next.params as { id?: string } | undefined)?.id;
        if (current?.name === next.name && open !== wanted) navigationRef.dispatch(StackActions.push(next.name, next.params));
        else navigationRef.navigate(next.name as 'chat', next.params as PhoneParams['chat']);
        return true;
      },
      back: () => {
        if (!navigationRef.isReady() || !navigationRef.canGoBack()) return false;
        navigationRef.goBack();
        return true;
      },
      swap: (route) => {
        if (!navigationRef.isReady()) return false;
        const next = paramsOf(route);
        if (next.name === 'root' || !navigationRef.canGoBack()) return false;
        navigationRef.dispatch(StackActions.replace(next.name, next.params));
        return true;
      },
    });
    return () => {
      setNavDrivers({ go: null, back: null, swap: null });
    };
  }, []);

  return (
    <Conn.Provider value={conn}>
      <NavigationContainer
        theme={theme}
        ref={navigationRef}
        {...(start === 'inbox' ? {} : { initialState: { routes: [{ name: 'root' as const }, { name: start }] } })}
        onStateChange={(state) => {
          if (!state) return;
          const current = state.routes[state.index];
          if (!current) return;
          const route = routeOf(current.name, current.params as never);
          const history = state.routes.slice(0, state.index).map((r) => ({ route: routeOf(r.name, r.params as never), tab: useApp.getState().tab }));
          // A tab is the Inbox itself, or Chats or Settings standing on it (Settings opened from anywhere else is a page).
          if (state.index === 0 && route.name === 'inbox') keepTab('inbox');
          else if (state.index === 1 && (route.name === 'chats' || route.name === 'settings')) keepTab(route.name);
          useApp.setState({ route, history });
        }}
      >
        <Stack.Navigator initialRouteName="root" screenOptions={screenOptions}>
          <Stack.Screen name="root" component={RootScreen} options={workOptions()} />
          <Stack.Screen name="chat" component={ChatScreenNav} options={{ gestureEnabled: true, headerBackButtonDisplayMode: 'minimal', title: PHONE_WORK.copy.chat }} />
          <Stack.Screen name="chats" component={ChatsNav} options={chatsOptions()} />
          <Stack.Screen name="project" component={ProjectScreenNav} options={largeOptions('')} />
          {/* Ticket 1899: New chat is a sheet: Cancel, Start, or swipe it down (what was typed is kept). */}
          <Stack.Screen name="new-chat" component={NewChatNav} options={{ presentation: 'modal' }} />
          <Stack.Screen name="changes" component={ChangesNav} options={pushedOptions(PHONE_REMOTE.app.changesTitle)} />
          <Stack.Screen name="settings" component={SettingsNav} options={({ navigation }) => {
            // A tab only when it stands on the Inbox; opened from a project (its Mac card) it is a page, with its Back.
            const { routes, index } = navigation.getState();
            return { ...pushedOptions(PHONE_REMOTE.v2.settings.title), ...(routes[index - 1]?.name === 'root' ? TAB : null) };
          }} />
        </Stack.Navigator>
      </NavigationContainer>
    </Conn.Provider>
  );
}
