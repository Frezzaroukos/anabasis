import { lazy } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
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
const BrandingPage = lazyPage(() => import('@/features/branding/BrandingPage'), 'BrandingPage');
const AdminPage = lazyPage(() => import('@/features/admin/AdminPage'), 'AdminPage');
const AchievementsPage = lazyPage(() => import('@/features/achievements/AchievementsPage'), 'AchievementsPage');
const CommunityPage = lazyPage(() => import('@/features/community/CommunityPage'), 'CommunityPage');
const PublicProfilePage = lazyPage(() => import('@/features/achievements/PublicProfilePage'), 'PublicProfilePage');
const LegalPage = lazyPage(() => import('@/features/legal/LegalPage'), 'LegalPage');
const WithdrawPage = lazyPage(() => import('@/features/legal/WithdrawPage'), 'WithdrawPage');
const HelpPage = lazyPage(() => import('@/features/support/HelpPage'), 'HelpPage');
const GuidePage = lazyPage(() => import('@/features/guide/GuidePage'), 'GuidePage');
const ChangelogPage = lazyPage(() => import('@/features/support/ChangelogPage'), 'ChangelogPage');
const FeedbackPage = lazyPage(() => import('@/features/support/FeedbackPage'), 'FeedbackPage');

/*
 * Το app σερβίρεται και από υποφάκελο (GitHub Pages: /anabasis/). Χωρίς
 * basename ο router θα έψαχνε το «/skills» στη ρίζα του domain και κάθε deep
 * link θα έσπαγε. Το `import.meta.env.BASE_URL` το γεμίζει το Vite από το
 * `base`, οπότε η μία ρύθμιση καλύπτει build + routing.
 */
const basename = import.meta.env.BASE_URL.replace(/\/$/, '');

export const router = createBrowserRouter(
  [
  {
    path: '/',
    element: <RootLayout />,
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
      { path: 'achievements', element: <AchievementsPage /> },
      { path: 'community', element: <CommunityPage /> },
      { path: 'u/:username', element: <PublicProfilePage /> },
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
      // Οι Ρυθμίσεις είναι hub + υποσελίδες: η μία μακριά στήλη είχε γίνει
      // αδιάβαστη. Το /profile μένει ως redirect — παλιά links & PWA shortcuts.
      { path: 'settings', element: <SettingsPage /> },
      { path: 'settings/account', element: <AccountPage /> },
      { path: 'reset-password', element: <PasswordResetPage /> },
      { path: 'settings/profiles', element: <Navigate to="/settings/account" replace /> },
      { path: 'settings/appearance', element: <AppearanceSettingsPage /> },
      { path: 'settings/training', element: <TrainingSettingsPage /> },
      { path: 'settings/data', element: <DataSettingsPage /> },
      { path: 'settings/about', element: <AboutSettingsPage /> },
      { path: 'profile', element: <Navigate to="/settings/account" replace /> },
      { path: 'goals', element: <GoalsPage /> },
      { path: 'import', element: <ImportPage /> },
      { path: 'branding', element: <BrandingPage /> },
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
  ],
  { basename: basename || undefined },
);
