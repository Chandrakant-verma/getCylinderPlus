import { lazy, Suspense, useContext } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AdminDataContext, CaptainDataContext, UserDataContext } from "./contexts/contexts";
import ProtectedRoute from "./pages/ProtectedRoute";
import Welcome from "./pages/Welcome";
import { ActionLink, Card, Empty, Skeleton } from "./ui/Kit";

const PortalLayout = lazy(() => import("./layouts/PortalLayout"));
const AuthPage = lazy(() => import("./pages/AuthPage"));
const Inventory = lazy(() => import("./features/inventory/Inventory"));
const Support = lazy(() => import("./features/support/Support"));
const Receipt = lazy(() => import("./features/customer/Receipt"));
const UserHome = lazy(() => import("./pages/UserHome"));
const CaptainHome = lazy(() => import("./pages/CaptainHome"));
const AdminHome = lazy(() => import("./pages/AdminHome"));
const Profile = lazy(() => import("./pages/AccountProfile"));
const Notifications = lazy(() => import("./pages/NotificationsPage"));
const OrderHistory = lazy(() => import("./features/customer/OrderHistory"));
const UserTracking = lazy(() => import("./components/LiveTrackForUser"));
const CaptainTracking = lazy(() => import("./components/LiveTrackForCaptain"));
const VerifyOtp = lazy(() => import("./components/OrderReached"));
const WaitingPayment = lazy(() => import("./pages/CaptainWaitingPayment"));
const Payment = lazy(() => import("./pages/Payment"));
const Records = lazy(() => import("./features/admin/Records"));
const Operations = lazy(() => import("./features/admin/Operations"));
const Audit = lazy(() => import("./features/admin/AuditHistory"));
const Assistant = lazy(() => import("./features/assistant/Assistant"));
const Knowledge = lazy(() => import("./features/admin/Knowledge"));
const Analyze = lazy(() => import("./components/AdminAnalyze"));

function PrivatePortal({ portal }) {
  const { setUser } = useContext(UserDataContext);
  const { setCaptain } = useContext(CaptainDataContext);
  const { setAdmin } = useContext(AdminDataContext);
  const [role, setAccount] = { users: ["user", setUser], captains: ["captain", setCaptain], admins: ["admin", setAdmin] }[portal];
  return <ProtectedRoute role={role} setAccount={setAccount}><PortalLayout portal={portal} /></ProtectedRoute>;
}

export default function App() {
  return <Suspense fallback={<main className="session-page"><Card><Skeleton label="Loading page" /></Card></main>}>
    <Routes>
      <Route path="/" element={<Welcome />} />
      <Route path="/users/login" element={<AuthPage key="user-login" portal="users" />} />
      <Route path="/users/signup" element={<AuthPage key="user-signup" portal="users" register />} />
      <Route path="/captains/login" element={<AuthPage key="captain-login" portal="captains" />} />
      <Route path="/captains/signup" element={<AuthPage key="captain-signup" portal="captains" register />} />
      <Route path="/admins/login" element={<AuthPage key="admin-login" portal="admins" />} />
      <Route path="/users" element={<PrivatePortal portal="users" />}>
        <Route index element={<Navigate to="home" replace />} />
        <Route path="home" element={<UserHome />} />
        <Route path="profile" element={<Profile portal="users" />} />
        <Route path="notifications" element={<Notifications portal="users" />} />
        <Route path="orders" element={<OrderHistory />} />
        <Route path="orders/:orderId/receipt" element={<Receipt />} />
        <Route path="support" element={<Support />} />
        <Route path="assistant" element={<Assistant />} />
        <Route path="track-order" element={<UserTracking />} />
        <Route path="payment" element={<Payment key="payment" />} />
        <Route path="successful" element={<Payment key="receipt" confirmation />} />
      </Route>
      <Route path="/captains" element={<PrivatePortal portal="captains" />}>
        <Route index element={<Navigate to="home" replace />} />
        <Route path="home" element={<CaptainHome key="deliveries" />} />
        <Route path="history" element={<CaptainHome key="history" historyOnly />} />
        <Route path="profile" element={<Profile portal="captains" />} />
        <Route path="notifications" element={<Notifications portal="captains" />} />
        <Route path="live-track" element={<CaptainTracking />} />
        <Route path="waiting-payment" element={<WaitingPayment />} />
        <Route path="reached" element={<VerifyOtp />} />
      </Route>
      <Route path="/admins" element={<PrivatePortal portal="admins" />}>
        <Route index element={<Navigate to="home" replace />} />
        <Route path="home" element={<AdminHome />} />
        <Route path="profile" element={<Profile portal="admins" />} />
        <Route path="notifications" element={<Notifications portal="admins" />} />
        <Route path="usersList" element={<Records key="customers" kind="users" />} />
        <Route path="captainsList" element={<Records key="captains" kind="captains" />} />
        <Route path="ordersList" element={<Records key="orders" kind="orders" />} />
        <Route path="branches" element={<Operations />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="support" element={<Support admin />} />
        <Route path="orders/:orderId/receipt" element={<Receipt portal="admins" />} />
        <Route path="analyze" element={<Analyze />} />
        <Route path="audit" element={<Audit />} />
        <Route path="knowledge" element={<Knowledge />} />
      </Route>
      <Route path="*" element={<main className="session-page"><Card><Empty title="Page not found" action={<ActionLink to="/">Return home</ActionLink>} /></Card></main>} />
    </Routes>
  </Suspense>;
}
