import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { StatusBar } from 'expo-status-bar';
import { hasSupabaseConfig, supabase } from './src/lib/supabase';

type Profile = { id: string; full_name: string; role: 'admin' | 'crew' };
type EventRow = {
  id: string; title: string; description: string | null; location: string;
  starts_at: string; ends_at: string; pay_amount: number; status: 'open' | 'cancelled' | 'completed';
};
type Application = {
  id: string; event_id: string; user_id: string; status: 'pending' | 'approved' | 'rejected';
  check_in_at: string | null; check_out_at: string | null; payment_status: 'unpaid' | 'paid';
};

const colors = { ink: '#152238', muted: '#66758a', blue: '#3157d5', pale: '#f5f7fb', line: '#e4e9f1', green: '#13795b', red: '#b33c4b', white: '#fff' };

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [events, setEvents] = useState<EventRow[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [pay, setPay] = useState('');

  const loadProfile = useCallback(async (current: Session | null) => {
    if (!current) { setProfile(null); setEvents([]); setApplications([]); return; }
    const { data, error } = await supabase.from('profiles').select('id, full_name, role').eq('id', current.user.id).maybeSingle();
    if (error) Alert.alert('Profile error', error.message);
    setProfile(data as Profile | null);
  }, []);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      await loadProfile(data.session);
      if (mounted) setBooting(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, current) => {
      setSession(current);
      // Defer Supabase queries until the auth callback has returned.
      setTimeout(() => { if (mounted) void loadProfile(current); }, 0);
    });
    return () => { mounted = false; listener.subscription.unsubscribe(); };
  }, [loadProfile]);

  const loadData = useCallback(async () => {
    if (!session || !profile) return;
    const [eventResult, appResult] = await Promise.all([
      supabase.from('events').select('*').order('starts_at', { ascending: true }),
      supabase.from('applications').select('*').order('created_at', { ascending: false }),
    ]);
    if (eventResult.error) Alert.alert('Could not load events', eventResult.error.message);
    else setEvents((eventResult.data ?? []) as EventRow[]);
    if (appResult.error) Alert.alert('Could not load applications', appResult.error.message);
    else {
      const rows = (appResult.data ?? []) as Application[];
      setApplications(rows);
      if (profile.role === 'admin' && rows.length) {
        const ids = [...new Set(rows.map((row) => row.user_id))];
        const { data, error } = await supabase.from('profiles').select('id, full_name').in('id', ids);
        if (!error) setNames(Object.fromEntries((data ?? []).map((p) => [p.id, p.full_name || p.id.slice(0, 8)])));
      }
    }
  }, [session, profile]);

  useEffect(() => { void loadData(); }, [loadData]);
  const refresh = async () => { setRefreshing(true); await loadData(); setRefreshing(false); };
  const appByEvent = useMemo(() => new Map(applications.map((a) => [a.event_id, a])), [applications]);
  const eventById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);

  const authenticate = async () => {
    if (!hasSupabaseConfig) { Alert.alert('Supabase setup required', 'Copy .env.example to .env and add your Supabase Project URL and publishable key.'); return; }
    if (!email.trim() || !password) { Alert.alert('Missing details', 'Enter your email and password.'); return; }
    setBusy(true);
    try {
      if (mode === 'signup') {
        if (!name.trim()) throw new Error('Enter your full name.');
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim() } } });
        if (error) throw error;
        if (!data.session) Alert.alert('Check your email', 'Confirm your email address, then sign in.');
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      }
    } catch (error) { Alert.alert('Authentication failed', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const apply = async (event: EventRow) => {
    if (!session) return;
    setBusy(true);
    const { error } = await supabase.from('applications').insert({ event_id: event.id, user_id: session.user.id });
    setBusy(false);
    if (error) Alert.alert('Application failed', error.code === '23505' ? 'You already applied for this event.' : error.message);
    else { Alert.alert('Application submitted', 'Your application is now pending.'); await loadData(); }
  };

  const createEvent = async () => {
    if (!title.trim() || !location.trim() || !startsAt.trim() || !endsAt.trim() || !pay.trim()) {
      Alert.alert('Missing details', 'Complete title, location, start/end time, and pay.'); return;
    }
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    const amount = Number(pay);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start || !Number.isFinite(amount) || amount < 0) {
      Alert.alert('Invalid event details', 'Use valid date/time values (for example 2026-09-20T09:00:00+08:00), end after start, and a non-negative pay amount.'); return;
    }
    setBusy(true);
    const { error } = await supabase.from('events').insert({ title: title.trim(), description: description.trim() || null, location: location.trim(), starts_at: start.toISOString(), ends_at: end.toISOString(), pay_amount: amount, created_by: session?.user.id });
    setBusy(false);
    if (error) Alert.alert('Could not create event', error.message);
    else { setTitle(''); setDescription(''); setLocation(''); setStartsAt(''); setEndsAt(''); setPay(''); await loadData(); }
  };

  const decideApplication = async (application: Application, status: 'approved' | 'rejected') => {
    const { error } = await supabase.from('applications').update({ status }).eq('id', application.id);
    if (error) Alert.alert('Update failed', error.message); else await loadData();
  };

  const setPayment = async (application: Application, payment_status: 'paid' | 'unpaid') => {
    const { error } = await supabase.from('applications').update({ payment_status }).eq('id', application.id);
    if (error) Alert.alert('Payment update failed', error.message); else await loadData();
  };

  const punch = async (application: Application, action: 'check_in' | 'check_out') => {
    const { error } = await supabase.rpc(action, { application_id: application.id });
    if (error) Alert.alert(action === 'check_in' ? 'Check-in failed' : 'Check-out failed', error.message);
    else { Alert.alert('Success', action === 'check_in' ? 'You are checked in.' : 'You are checked out.'); await loadData(); }
  };

  if (booting) return <View style={styles.center}><ActivityIndicator size="large" color={colors.blue} /><Text style={styles.muted}>Loading Crew Event…</Text></View>;

  if (!session) return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.authWrap} keyboardShouldPersistTaps="handled">
        <View style={styles.brandMark}><Text style={styles.brandMarkText}>C</Text></View>
        <Text style={styles.eyebrow}>CREW EVENT</Text>
        <Text style={styles.hero}>Good events{ '\n' }start with good crews.</Text>
        <Text style={styles.muted}>Find a shift, apply, and manage your event day in one place.</Text>
        {!hasSupabaseConfig && <View style={styles.notice}><Text style={styles.noticeText}>Setup needed: add your Supabase URL and publishable key to .env. See README.</Text></View>}
        <View style={styles.authCard}>
          {mode === 'signup' && <Field label="FULL NAME" value={name} onChangeText={setName} placeholder="Your name" />}
          <Field label="EMAIL" value={email} onChangeText={setEmail} placeholder="you@example.com" autoCapitalize="none" keyboardType="email-address" />
          <Field label="PASSWORD" value={password} onChangeText={setPassword} placeholder="At least 6 characters" secureTextEntry />
          <Button title={busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create crew account'} onPress={() => void authenticate()} disabled={busy} />
          <Pressable onPress={() => setMode(mode === 'login' ? 'signup' : 'login')} style={styles.linkButton}><Text style={styles.link}>{mode === 'login' ? 'New here? Create a crew account' : 'Already registered? Sign in'}</Text></Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );

  if (!profile) return <View style={styles.center}><ActivityIndicator size="large" color={colors.blue} /><Text style={styles.muted}>Setting up your account…</Text><Button title="Retry" onPress={() => void loadProfile(session)} /></View>;

  const visibleEvents = profile.role === 'crew' ? events.filter((event) => event.status === 'open') : events;
  const crewApps = applications.filter((application) => application.user_id === session.user.id);
  const pendingApps = applications.filter((application) => application.status === 'pending');

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <View style={styles.topBar}><View><Text style={styles.eyebrow}>CREW EVENT</Text><Text style={styles.topTitle}>Hello, {profile.full_name || 'there'}</Text></View><Pressable onPress={() => void supabase.auth.signOut()}><Text style={styles.link}>Sign out</Text></Pressable></View>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.blue} />}>
        <View style={styles.roleBanner}><Text style={styles.roleLabel}>{profile.role.toUpperCase()} WORKSPACE</Text><Text style={styles.roleCopy}>{profile.role === 'admin' ? 'Manage listings, crew applications, and payouts.' : 'Browse open events and track your shifts and pay.'}</Text></View>

        {profile.role === 'admin' && <>
          <SectionTitle title="Create an event" subtitle="Publish a crew opportunity" />
          <View style={styles.card}>
            <Field label="EVENT TITLE" value={title} onChangeText={setTitle} placeholder="Summer music festival" />
            <Field label="DESCRIPTION" value={description} onChangeText={setDescription} placeholder="What the crew will do" multiline />
            <Field label="LOCATION" value={location} onChangeText={setLocation} placeholder="Venue or address" />
            <Field label="START (ISO DATE/TIME)" value={startsAt} onChangeText={setStartsAt} placeholder="2026-09-20T09:00:00+08:00" />
            <Field label="END (ISO DATE/TIME)" value={endsAt} onChangeText={setEndsAt} placeholder="2026-09-20T18:00:00+08:00" />
            <Field label="PAY AMOUNT" value={pay} onChangeText={setPay} placeholder="150" keyboardType="decimal-pad" />
            <Button title={busy ? 'Saving…' : 'Publish event'} onPress={() => void createEvent()} disabled={busy} />
          </View>
          <SectionTitle title="Applications" subtitle={`${pendingApps.length} pending review`} />
          {applications.length === 0 ? <Empty text="Applications will appear here when crew apply." /> : applications.map((application) => {
            const event = eventById.get(application.event_id);
            return <View key={application.id} style={styles.card}>
              <View style={styles.rowBetween}><Text style={styles.cardTitle}>{event?.title ?? 'Event'}</Text><Pill label={application.status} /></View>
              <Text style={styles.muted}>{names[application.user_id] ?? application.user_id.slice(0, 8)} · {event?.location ?? '—'}</Text>
              <Text style={styles.smallLine}>Check-in: {formatDate(application.check_in_at)} · Check-out: {formatDate(application.check_out_at)}</Text>
              <View style={styles.rowBetween}><Text style={styles.smallLine}>Payment: {application.payment_status}</Text><Button title={application.payment_status === 'paid' ? 'Mark unpaid' : 'Mark paid'} small secondary onPress={() => void setPayment(application, application.payment_status === 'paid' ? 'unpaid' : 'paid')} /></View>
              {application.status === 'pending' && <View style={styles.actions}><Button title="Approve" small onPress={() => void decideApplication(application, 'approved')} /><Button title="Reject" small danger onPress={() => void decideApplication(application, 'rejected')} /></View>}
            </View>;
          })}
        </>}

        <SectionTitle title={profile.role === 'admin' ? 'All events' : 'Open events'} subtitle={profile.role === 'crew' ? 'Choose an event to apply for' : 'Your published event listings'} />
        {visibleEvents.length === 0 ? <Empty text="No events yet. Pull down to refresh." /> : visibleEvents.map((event) => {
          const application = appByEvent.get(event.id);
          return <View key={event.id} style={styles.card}>
            <View style={styles.rowBetween}><Text style={styles.cardTitle}>{event.title}</Text><Pill label={event.status} /></View>
            <Text style={styles.muted}>{event.location} · {formatDate(event.starts_at)}</Text>
            {!!event.description && <Text style={styles.description}>{event.description}</Text>}
            <View style={styles.rowBetween}><Text style={styles.pay}>Pay {Number(event.pay_amount).toFixed(2)}</Text>{profile.role === 'crew' && !application && <Button title="Apply" small onPress={() => void apply(event)} disabled={busy} />}</View>
            {profile.role === 'crew' && application && <View style={styles.applicationBox}><View style={styles.rowBetween}><Pill label={application.status} /><Text style={styles.smallLine}>Payment: {application.payment_status}</Text></View>
              {application.status === 'approved' && <View style={styles.actions}>
                {!application.check_in_at && <Button title="Check in" small onPress={() => void punch(application, 'check_in')} />}
                {!!application.check_in_at && !application.check_out_at && <Button title="Check out" small onPress={() => void punch(application, 'check_out')} />}
                {!!application.check_in_at && <Text style={styles.smallLine}>In: {formatDate(application.check_in_at)}</Text>}
                {!!application.check_out_at && <Text style={styles.smallLine}>Out: {formatDate(application.check_out_at)}</Text>}
              </View>}
            </View>}
          </View>;
        })}
        {profile.role === 'crew' && <><SectionTitle title="My applications" subtitle="Application, attendance, and pay status" />{crewApps.length === 0 ? <Empty text="You have not applied to an event yet." /> : crewApps.map((application) => <View key={application.id} style={styles.card}><Text style={styles.cardTitle}>{eventById.get(application.event_id)?.title ?? 'Event'}</Text><View style={styles.rowBetween}><Pill label={application.status} /><Text style={styles.smallLine}>Payment: {application.payment_status}</Text></View></View>)}</>}
        <Text style={styles.footer}>Crew Event · Supabase-secured workspace</Text>
      </ScrollView>
    </View>
  );
}

function formatDate(value: string | null) { return value ? new Date(value).toLocaleString() : 'Not yet'; }
function Field(props: { label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; secureTextEntry?: boolean; autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters'; keyboardType?: 'default' | 'email-address' | 'decimal-pad'; multiline?: boolean }) {
  return <View style={styles.field}><Text style={styles.fieldLabel}>{props.label}</Text><TextInput value={props.value} onChangeText={props.onChangeText} placeholder={props.placeholder} placeholderTextColor="#9aa5b5" secureTextEntry={props.secureTextEntry} autoCapitalize={props.autoCapitalize ?? 'sentences'} keyboardType={props.keyboardType ?? 'default'} multiline={props.multiline} style={[styles.input, props.multiline && styles.multiline]} /></View>;
}
function Button({ title, onPress, disabled, small, secondary, danger }: { title: string; onPress: () => void; disabled?: boolean; small?: boolean; secondary?: boolean; danger?: boolean }) {
  return <Pressable disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, small && styles.buttonSmall, secondary && styles.buttonSecondary, danger && styles.buttonDanger, disabled && styles.buttonDisabled, pressed && !disabled && styles.pressed]}><Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{title}</Text></Pressable>;
}
function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) { return <View style={styles.sectionTitle}><Text style={styles.sectionHeading}>{title}</Text><Text style={styles.muted}>{subtitle}</Text></View>; }
function Pill({ label }: { label: string }) {
  const positive = ['approved', 'open', 'paid'].includes(label);
  const negative = ['rejected', 'cancelled'].includes(label);
  return <View style={[styles.pill, positive && styles.pillGreen, negative && styles.pillRed]}><Text style={[styles.pillText, positive && styles.pillGreenText, negative && styles.pillRedText]}>{label}</Text></View>;
}
function Empty({ text }: { text: string }) { return <View style={styles.empty}><Text style={styles.muted}>{text}</Text></View>; }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.pale }, center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, backgroundColor: colors.pale },
  authWrap: { flexGrow: 1, justifyContent: 'center', padding: 24, paddingTop: 56 }, brandMark: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', marginBottom: 26 }, brandMarkText: { color: colors.white, fontWeight: '900', fontSize: 24 }, eyebrow: { color: colors.blue, letterSpacing: 2, fontSize: 11, fontWeight: '800', marginBottom: 8 }, hero: { fontSize: 34, lineHeight: 40, fontWeight: '800', color: colors.ink, marginBottom: 12 }, muted: { color: colors.muted, fontSize: 13, lineHeight: 19 }, notice: { backgroundColor: '#fff3d4', borderRadius: 12, padding: 13, marginTop: 22 }, noticeText: { color: '#765615', fontSize: 13, lineHeight: 19 }, authCard: { backgroundColor: colors.white, borderRadius: 20, padding: 20, marginTop: 24, borderWidth: 1, borderColor: colors.line },
  topBar: { backgroundColor: colors.white, paddingHorizontal: 22, paddingTop: Platform.OS === 'ios' ? 62 : 34, paddingBottom: 17, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderColor: colors.line }, topTitle: { fontSize: 22, fontWeight: '800', color: colors.ink }, content: { padding: 18, paddingBottom: 50 }, roleBanner: { backgroundColor: '#e9efff', borderRadius: 16, padding: 16, marginBottom: 18 }, roleLabel: { color: colors.blue, fontWeight: '800', fontSize: 11, letterSpacing: 1.2, marginBottom: 5 }, roleCopy: { color: colors.ink, fontSize: 14 }, sectionTitle: { marginTop: 18, marginBottom: 12 }, sectionHeading: { color: colors.ink, fontWeight: '800', fontSize: 20, marginBottom: 3 }, card: { backgroundColor: colors.white, borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: colors.line }, cardTitle: { color: colors.ink, fontSize: 16, fontWeight: '800', flexShrink: 1, marginRight: 8 }, rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }, description: { color: colors.ink, lineHeight: 20, marginTop: 10, marginBottom: 8 }, pay: { color: colors.green, fontWeight: '800', marginTop: 7 }, applicationBox: { borderTopWidth: 1, borderColor: colors.line, marginTop: 13, paddingTop: 12 }, smallLine: { color: colors.muted, fontSize: 12, marginTop: 6, flexShrink: 1 }, actions: { flexDirection: 'row', alignItems: 'center', gap: 9, flexWrap: 'wrap', marginTop: 10 },
  field: { marginBottom: 14 }, fieldLabel: { color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1, marginBottom: 7 }, input: { borderWidth: 1, borderColor: colors.line, borderRadius: 11, paddingHorizontal: 12, paddingVertical: 11, color: colors.ink, backgroundColor: colors.white, fontSize: 14 }, multiline: { minHeight: 72, textAlignVertical: 'top' }, button: { minHeight: 46, backgroundColor: colors.blue, borderRadius: 11, paddingHorizontal: 17, alignItems: 'center', justifyContent: 'center' }, buttonSmall: { minHeight: 36, paddingHorizontal: 13 }, buttonSecondary: { backgroundColor: '#edf1f8' }, buttonDanger: { backgroundColor: colors.red }, buttonDisabled: { opacity: 0.55 }, pressed: { opacity: 0.8 }, buttonText: { color: colors.white, fontWeight: '800', fontSize: 13 }, buttonSecondaryText: { color: colors.ink }, linkButton: { paddingTop: 17, alignItems: 'center' }, link: { color: colors.blue, fontWeight: '700', fontSize: 13 }, pill: { backgroundColor: '#edf1f8', borderRadius: 30, paddingHorizontal: 10, paddingVertical: 5 }, pillText: { color: colors.muted, fontSize: 11, fontWeight: '800', textTransform: 'capitalize' }, pillGreen: { backgroundColor: '#e5f5ee' }, pillGreenText: { color: colors.green }, pillRed: { backgroundColor: '#fdecef' }, pillRedText: { color: colors.red }, empty: { backgroundColor: colors.white, borderRadius: 14, padding: 18, borderWidth: 1, borderColor: colors.line }, footer: { textAlign: 'center', color: '#9aa5b5', fontSize: 11, marginTop: 28 },
});
