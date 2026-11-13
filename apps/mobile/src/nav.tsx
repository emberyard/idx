import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackNavigationOptions } from '@react-navigation/native-stack';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { noteLeftChat } from './links';
import { setNavDrivers, useApp, type Route } from './store';
import { ChangesScreen } from './screens/Changes';
import { ChatV2 } from './screens/ChatV2';
import { InboxV2 } from './screens/InboxV2';
import { NewChatScreen } from './screens/NewChat';
import { ProjectDetail } from './screens/ProjectDetail';
import { ProjectsScreen } from './screens/Projects';
import { ResultDetailScreen } from './screens/ResultDetail';
import { ResultsScreen } from './screens/Results';
import { SettingsScreen } from './screens/Settings';
import { GuestRoute, StepUpRoute } from './link/screens';
import { UsageScreen } from './screens/Usage';
import { ShellFrame } from './tabs';
import { useTheme } from './theme';

/** Stack param list. `root` is the tab shell (Inbox or Projects). */
export type PhoneParams = {
  root: undefined;
  chat: { id: string };
  project: { id: string };
  'new-chat': { projectId?: string };
  changes: { id: string; summaryId: string };
  results: undefined;
  result: { id: string };
  usage: undefined;
  settings: undefined;
  'step-up': { sessionId: string; permissionId: string; decision: 'allow' | 'always' | 'bypass' };
  guest: { url: string };
};

export const navigationRef = createNavigationContainerRef<PhoneParams>();

const Conn = createContext<Connection | null>(null);
function useConn(): Connection {
  const conn = useContext(Conn);
  if (!conn) throw new Error('Phone navigation is mounted without a connection');
  return conn;
}

function routeOf(name: string, params: Partial<PhoneParams[keyof PhoneParams]> | undefined): Route {
  const p = params as { id?: string; projectId?: string; summaryId?: string } | undefined;
  if (name === 'chat' && p?.id) return { name: 'chat', id: p.id };
  if (name === 'project' && p?.id) return { name: 'project', id: p.id };
  if (name === 'new-chat') return p?.projectId ? { name: 'new-chat', projectId: p.projectId } : { name: 'new-chat' };
  if (name === 'changes' && p?.id && p.summaryId) return { name: 'changes', id: p.id, summaryId: p.summaryId };
  if (name === 'results') return { name: 'results' };
  if (name === 'result' && p?.id) return { name: 'result', id: p.id };
  if (name === 'usage') return { name: 'usage' };
  if (name === 'settings') return { name: 'settings' };
  if (name === 'step-up' && p && 'sessionId' in (params as object) && 'permissionId' in (params as object)) {
    const step = params as PhoneParams['step-up'];
    return { name: 'step-up', sessionId: step.sessionId, permissionId: step.permissionId, decision: step.decision };
  }
  if (name === 'guest') return { name: 'guest', url: (params as { url?: string } | undefined)?.url ?? '' };
  return { name: 'inbox' };
}

function paramsOf(route: Route): { name: keyof PhoneParams; params?: PhoneParams[keyof PhoneParams] } {
  switch (route.name) {
    case 'chat': return { name: 'chat', params: { id: route.id } };
    case 'project': return { name: 'project', params: { id: route.id } };
    case 'new-chat': return { name: 'new-chat', params: route.projectId ? { projectId: route.projectId } : {} };
    case 'changes': return { name: 'changes', params: { id: route.id, summaryId: route.summaryId } };
    case 'results': return { name: 'results' };
    case 'result': return { name: 'result', params: { id: route.id } };
    case 'usage': return { name: 'usage' };
    case 'settings': return { name: 'settings' };
    case 'step-up': return { name: 'step-up', params: { sessionId: route.sessionId, permissionId: route.permissionId, decision: route.decision } };
    case 'guest': return { name: 'guest', params: { url: route.url } };
    default: return { name: 'root' };
  }
}

/** IDX-1185 PH-67: the system search bar under the large Inbox title. */
export function inboxSearchOptions(): NativeStackNavigationOptions {
  return {
    headerShown: true,
    headerLargeTitle: true,
    title: PHONE_REMOTE.native.copy.inbox,
    headerBackVisible: false,
    headerSearchBarOptions: {
      placeholder: PHONE_V2.copy.search.placeholder,
      hideWhenScrolling: false,
      autoCapitalize: 'none',
      onChangeText: (e) => useApp.setState({ inboxQuery: e.nativeEvent.text }),
    },
  };
}

const Stack = createNativeStackNavigator<PhoneParams>();

function RootScreen() {
  const conn = useConn();
  const tab = useApp((s) => s.tab);
  return (
    <ShellFrame>
      {tab === 'inbox' ? <InboxV2 conn={conn} /> : <ProjectsScreen conn={conn} />}
    </ShellFrame>
  );
}
function ChatScreenNav({ route }: { route: { params: PhoneParams['chat'] } }) {
  return <ChatV2 id={route.params.id} conn={useConn()} />;
}
function ProjectScreenNav({ route }: { route: { params: PhoneParams['project'] } }) {
  const conn = useConn();
  return <ShellFrame><ProjectDetail id={route.params.id} conn={conn} /></ShellFrame>;
}
function NewChatNav({ route }: { route: { params: PhoneParams['new-chat'] } }) {
  return <NewChatScreen conn={useConn()} projectId={route.params.projectId} />;
}
function ChangesNav({ route }: { route: { params: PhoneParams['changes'] } }) {
  return <ChangesScreen conn={useConn()} id={route.params.id} summaryId={route.params.summaryId} />;
}
function ResultsNav() {
  return <ResultsScreen conn={useConn()} />;
}
function ResultNav({ route }: { route: { params: PhoneParams['result'] } }) {
  return <ResultDetailScreen conn={useConn()} id={route.params.id} />;
}
function UsageNav() {
  return <UsageScreen conn={useConn()} />;
}
function SettingsNav() {
  const origin = useApp((s) => s.hosts?.[0]?.origin ?? '');
  return <SettingsScreen conn={useConn()} origin={origin} />;
}
function StepUpNav({ route }: { route: { params: PhoneParams['step-up'] } }) {
  const { sessionId, permissionId, decision } = route.params;
  return <StepUpRoute conn={useConn()} sessionId={sessionId} permissionId={permissionId} decision={decision} />;
}
function GuestNav({ route }: { route: { params: PhoneParams['guest'] } }) {
  return <GuestRoute conn={useConn()} url={route.params.url} />;
}

/**
 * IDX-1185 PH-27: the system stack. Interactive back swipe, a large title on the lists, and the search bar.
 * Pushed screens keep their own bar (a chevron, no long back word) and the system pop gesture.
 */
export function PhoneNav({ conn }: { conn: Connection }) {
  const { c, name } = useTheme();
  const screenOptions = useMemo<NativeStackNavigationOptions>(() => ({
    headerShown: false,
    gestureEnabled: true,
    fullScreenGestureEnabled: false,
    headerTintColor: c.foreground,
    headerStyle: { backgroundColor: c.background },
    headerTitleStyle: { color: c['foreground-strong'] },
    contentStyle: { backgroundColor: c.background },
  }), [c, name]);

  useEffect(() => {
    useApp.setState({ nativeChrome: true });
    setNavDrivers({
      go: (route) => {
        if (!navigationRef.isReady()) return false;
        const next = paramsOf(route);
        if (next.name === 'root') navigationRef.navigate('root');
        else navigationRef.navigate(next.name as 'chat', next.params as PhoneParams['chat']);
        return true;
      },
      back: () => {
        if (!navigationRef.isReady() || !navigationRef.canGoBack()) return false;
        navigationRef.goBack();
        return true;
      },
    });
    return () => {
      setNavDrivers({ go: null, back: null });
      useApp.setState({ nativeChrome: false });
    };
  }, []);

  return (
    <Conn.Provider value={conn}>
      <NavigationContainer
        ref={navigationRef}
        onStateChange={(state) => {
          if (!state) return;
          const current = state.routes[state.index];
          if (!current) return;
          const route = routeOf(current.name, current.params as never);
          const history = state.routes.slice(0, state.index).map((r) => ({ route: routeOf(r.name, r.params as never), tab: useApp.getState().tab }));
          const prev = useApp.getState().route;
          if (prev.name === 'chat' && route.name === 'inbox') noteLeftChat(prev.id);
          useApp.setState({ route, history });
        }}
      >
        <Stack.Navigator initialRouteName="root" screenOptions={screenOptions}>
          <Stack.Screen name="root" component={RootScreen} options={inboxSearchOptions()} />
          <Stack.Screen name="chat" component={ChatScreenNav} options={{ gestureEnabled: true, headerBackButtonDisplayMode: 'minimal' }} />
          <Stack.Screen name="project" component={ProjectScreenNav} />
          <Stack.Screen name="new-chat" component={NewChatNav} />
          <Stack.Screen name="changes" component={ChangesNav} />
          <Stack.Screen name="results" component={ResultsNav} />
          <Stack.Screen name="result" component={ResultNav} />
          <Stack.Screen name="usage" component={UsageNav} />
          <Stack.Screen name="settings" component={SettingsNav} />
          <Stack.Screen name="step-up" component={StepUpNav} />
          <Stack.Screen name="guest" component={GuestNav} />
        </Stack.Navigator>
      </NavigationContainer>
    </Conn.Provider>
  );
}

/** @deprecated The stack replaced the hand-made pan. Kept so a stray import still mounts the system navigator's child. */
export function NavFrame({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
