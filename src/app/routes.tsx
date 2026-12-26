import { lazy } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { RouteError } from '@/components/ErrorBoundary';
import { IS_DEMO } from '@/lib/demo';
import { RootLayout } from './layouts/RootLayout';

/**
 * Κάθε σελίδα φορτώνεται lazy: το recharts (~χαμηλά εκατοντάδες KB) και οι
 * βαριές σελίδες μπαίνουν σε ξεχωριστά chunks, ώστε το πρώτο άνοιγμα να
 * κατεβάζει μόνο ό,τι χρειάζεται η αρχική. Named exports → μεταφράζονται
 * σε default μέσα στο import.
 */
const lazyPage = <T extends Record<string, React.ComponentType<unknown>>>(
  loader: () => Promise<T>,
  name: keyof T,
) => lazy(() => loader().then((m) => ({ default: m[name] })));

const DashboardPage = lazyPage(() => import('@/features/dashboard/DashboardPage'), 'DashboardPage');
const ActiveWorkoutRoute = lazyPage(() => import('@/features/workout/ActiveWorkoutRoute'), 'ActiveWorkoutRoute');
const ExerciseDetailPage = lazyPage(() => import('@/features/exercises/ExerciseDetailPage'), 'ExerciseDetailPage');
const ProgramsPage = lazyPage(() => import('@/features/programs/ProgramsPage'), 'ProgramsPage');
const ProgramDetailPage = lazyPage(() => import('@/features/programs/ProgramDetailPage'), 'ProgramDetailPage');
const ExercisesPage = lazyPage(() => import('@/features/exercises/ExercisesPage'), 'ExercisesPage');
const ActivitiesPage = lazyPage(() => import('@/features/activities/ActivitiesPage'), 'ActivitiesPage');
const HistoryPage = lazyPage(() => import('@/features/history/HistoryPage'), 'HistoryPage');
const CalendarPage = lazyPage(() => import('@/features/calendar/CalendarPage'), 'CalendarPage');
const BodyPage = lazyPage(() => import('@/features/body/BodyPage'), 'BodyPage');
const ProgressPage = lazyPage(() => import('@/features/progress/ProgressPage'), 'ProgressPage');
const SkillsPage = lazyPage(() => import('@/features/skills/SkillsPage'), 'SkillsPage');
const SkillDetailPage = lazyPage(() => import('@/features/skills/SkillDetailPage'), 'SkillDetailPage');
const SettingsPage = lazyPage(() => import('@/features/settings/SettingsPage'), 'SettingsPage');
const AccountPage = lazyPage(() => import('@/features/account/AccountPage'), 'AccountPage');
const LoginPage = lazyPage(() => import('@/features/account/LoginPage'), 'LoginPage');
const PlansPage = lazyPage(() => import('@/features/account/PlansPage'), 'PlansPage');
const PasswordResetPage = lazyPage(() => import('@/features/account/PasswordResetPage'), 'PasswordResetPage');
const AppearanceSettingsPage = lazyPage(() => import('@/features/settings/pages/AppearanceSettingsPage'), 'AppearanceSettingsPage');
const TrainingSettingsPage = lazyPage(() => import('@/features/settings/pages/TrainingSettingsPage'), 'TrainingSettingsPage');
const DataSettingsPage = lazyPage(() => import('@/features/settings/pages/DataSettingsPage'), 'DataSettingsPage');
const AboutSettingsPage = lazyPage(() => import('@/features/settings/pages/AboutSettingsPage'), 'AboutSettingsPage');
const ImportPage = lazyPage(() => import('@/features/import/ImportPage'), 'ImportPage');
const GoalsPage = lazyPage(() => import('@/features/goals/GoalsPage'), 'GoalsPage');
const WorkoutDetailPage = lazyPage(() => import('@/features/history/WorkoutDetailPage'), 'WorkoutDetailPage');
const AdminPage = lazyPage(() => import('@/features/admin/AdminPage'), 'AdminPage');
const ProfilePage = lazyPage(() => import('@/features/profile/ProfilePage'), 'ProfilePage');
const FriendsPage = lazyPage(() => import('@/features/friends/FriendsPage'), 'FriendsPage');
const PersonPage = lazyPage(() => import('@/features/friends/PersonPage'), 'PersonPage');
const InvitePage = lazyPage(() => import('@/features/friends/InvitePage'), 'InvitePage');
const CodePage = lazyPage(() => import('@/features/account/CodePage'), 'CodePage');
const LegalPage = lazyPage(() => import('@/features/legal/LegalPage'), 'LegalPage');
const WithdrawPage = lazyPage(() => import('@/features/legal/WithdrawPage'), 'WithdrawPage');
const HelpPage = lazyPage(() => import('@/features/support/HelpPage'), 'HelpPage');
const GuidePage = lazyPage(() => import('@/features/guide/GuidePage'), 'GuidePage');
const ChangelogPage = lazyPage(() => import('@/features/support/ChangelogPage'), 'ChangelogPage');
const FeedbackPage = lazyPage(() => import('@/features/support/FeedbackPage'), 'FeedbackPage');

export const router = createBrowserRouter([
  {
    path: '/',
    element: <RootLayout />,
    errorElement: <RouteError />,
    children: [
      // Το «μια ματιά» είναι η αρχική: ο χρήστης θέλει πρώτα να δει πού
      // βρίσκεται, και μετά να πατήσει έναρξη προπόνησης.
      { index: true, element: <DashboardPage /> },
      // Στη ρίζα ο server δίνει το landing· οι συνδεδεμένοι έρχονται από εδώ.
      { path: 'home', element: <Navigate to="/" replace /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'plans', element: <PlansPage /> },
      // Η έναρξη/καταγραφή προπόνησης γίνεται πλέον από το Calendar (v4).
      // Το /workout μένει ως legacy redirect (PWA shortcuts, παλιά links).
      { path: 'workout', element: <Navigate to="/calendar" replace /> },
      { path: 'workout/active', element: <ActiveWorkoutRoute /> },
      { path: 'admin', element: <AdminPage /> },
      { path: 'me', element: <ProfilePage /> },
      { path: 'friends', element: <FriendsPage /> },
      { path: 'u/:username', element: <PersonPage /> },
      { path: 'i/:token', element: <InvitePage /> },
      { path: 'code/:code', element: <CodePage /> },
      ...['achievements', 'profile'].map((path) => ({ path, element: <Navigate to="/me" replace /> })),
      { path: 'community', element: <Navigate to="/friends" replace /> },
      { path: 'programs', element: <ProgramsPage /> },
      { path: 'exercises', element: <ExercisesPage /> },
      { path: 'exercises/:exerciseId', element: <ExerciseDetailPage /> },
      { path: 'activities', element: <ActivitiesPage /> },
      { path: 'programs/:programId', element: <ProgramDetailPage /> },
      { path: 'history', element: <HistoryPage /> },
      { path: 'history/:workoutId', element: <WorkoutDetailPage /> },
      { path: 'calendar', element: <CalendarPage /> },
      { path: 'body', element: <BodyPage /> },
      { path: 'progress', element: <ProgressPage /> },
      { path: 'skills', element: <SkillsPage /> },
      { path: 'skills/:skillId', element: <SkillDetailPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'settings/account', element: <AccountPage /> },
      { path: 'reset-password', element: <PasswordResetPage /> },
      { path: 'settings/profiles', element: <Navigate to="/settings/account" replace /> },
      { path: 'settings/appearance', element: <AppearanceSettingsPage /> },
      { path: 'settings/training', element: <TrainingSettingsPage /> },
      { path: 'settings/data', element: <DataSettingsPage /> },
      { path: 'settings/about', element: <AboutSettingsPage /> },
      { path: 'goals', element: <GoalsPage /> },
      { path: 'import', element: <ImportPage /> },
      { path: 'legal/:doc', element: <LegalPage /> },
      { path: 'withdraw', element: <WithdrawPage /> },
      ...['privacy', 'terms', 'refund'].map((doc) => ({
        path: doc,
        element: <Navigate to={`/legal/${doc}`} replace />,
      })),
      { path: 'help', element: <HelpPage /> },
      { path: 'guide', element: <GuidePage /> },
      { path: 'whats-new', element: <ChangelogPage /> },
      { path: 'feedback', element: <FeedbackPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
], { basename: IS_DEMO ? '/demo' : '/' });
