import { useContext, useState } from "react";
import { Bell, Boxes, BookOpen, CircleHelp, ChevronLeft, ChevronRight, CircleUserRound, ClipboardList, House, LayoutDashboard, Menu, MessageCircle, Package, Settings, ShieldCheck, Sparkles, Truck, Users } from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { AdminDataContext, CaptainDataContext, SocketContext, UserDataContext } from "../contexts/contexts";
import { NotificationBell } from "../features/NotificationCenter";
import { usePortalAlerts } from "../hooks/usePortalAlerts";
import { personName } from "../domain/orders";
import { Brand, Dialog } from "../ui/Kit";
import { ThemeToggle } from "../ui/Theme";

const navigation = {
  users: [
    ["home", "Overview", House], ["track-order", "Track delivery", Truck], ["orders", "Order history", ClipboardList],
    ["notifications", "Alerts", Bell], ["profile", "Profile", CircleUserRound], ["support", "Support tickets", CircleHelp],
  ],
  captains: [
    ["home", "Deliveries", Truck], ["history", "History", ClipboardList], ["notifications", "Alerts", Bell], ["profile", "Profile", CircleUserRound],
  ],
  admins: [
    ["home", "Overview", LayoutDashboard], ["ordersList", "Orders", Package], ["usersList", "Customers", Users],
    ["captainsList", "Captains", Truck], ["branches", "Branches & pricing", Settings], ["inventory", "Inventory", Boxes], ["support", "Customer support", CircleHelp], ["analyze", "Intelligence", Sparkles], ["audit", "Audit history", ShieldCheck], ["knowledge", "Assistant knowledge", BookOpen],
    ["notifications", "Alerts", Bell], ["profile", "Profile", CircleUserRound],
  ],
};
const roles = { users: "Customer portal", captains: "Captain portal", admins: "Admin workspace" };

export default function PortalLayout({ portal }) {
  const { socket } = useContext(SocketContext);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const alerts = usePortalAlerts(socket, alertsOpen);
  const user = useContext(UserDataContext).user;
  const captain = useContext(CaptainDataContext).captain;
  const admin = useContext(AdminDataContext).admin;
  const account = { users: user, captains: captain, admins: admin }[portal];
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const path = useLocation().pathname.split("/").at(-1);
  const section = path === "assistant" && portal === "users" ? "Delivery assistant" : navigation[portal].find(([page]) => page === path)?.[1] ?? (portal === "users" ? "Your delivery" : "Delivery workspace");

  const links = (compact = false) => navigation[portal].filter(([page]) => !compact || page !== "support").map(([page, label, Icon]) => (
    <NavLink to={`/${portal}/${page}`} key={page} onClick={() => setMenuOpen(false)} title={collapsed ? label : undefined}
      className={({ isActive }) => `portal-link${isActive ? " is-active" : ""}`}>
      <Icon size={19} aria-hidden="true" /><span>{compact && label === "Track delivery" ? "Track" : compact && label === "Order history" ? "Orders" : label}</span>
    </NavLink>
  ));

  return (<div className={`portal portal--${portal}${collapsed ? " portal--collapsed" : ""}`}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <aside className="portal-sidebar">
      <div className="sidebar-brand"><Brand to={`/${portal}/home`} /></div>
      <div className="sidebar-section">{roles[portal]}</div>
      <nav aria-label={roles[portal]}>{links()}</nav>
      {portal === "admins" && <button type="button" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="sidebar-collapse icon-button" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed}>{collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}</button>}
    </aside>
    <div className="portal-content">
      <header className="portal-topbar">
        <div className="topbar-mobile"><Brand to={`/${portal}/home`} /></div>
        <div className="breadcrumb"><span>{roles[portal]}</span><ChevronRight size={14} aria-hidden="true" /><strong>{section}</strong></div>
        <div className="toolbar">
          <ThemeToggle />
          <NotificationBell portal={portal} open={alertsOpen} setOpen={setAlertsOpen} center={alerts} />
          <NavLink to={`/${portal}/profile`} className="avatar" title={personName(account)} aria-label="Open profile">{account?.name?.firstName?.[0] || <CircleUserRound size={19} />}</NavLink>
          {portal === "admins" && <button className="icon-button admin-mobile-menu" type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Menu size={21} /></button>}
        </div>
      </header>
      <main id="main-content" className="portal-main" tabIndex={-1}><Outlet context={alerts} /></main>
      {portal === "users" && path !== "assistant" && <NavLink className="assistant-launcher" to="/users/assistant" aria-label="Open delivery assistant"><MessageCircle size={21} aria-hidden="true" /><span>Ask support</span></NavLink>}
      {portal !== "admins" && <nav className="mobile-nav" aria-label={roles[portal]}>{links(true)}</nav>}
      {portal === "admins" && <Dialog open={menuOpen} onClose={() => setMenuOpen(false)} title="Admin workspace"><nav className="drawer-nav" aria-label="Admin menu">{links()}</nav></Dialog>}
    </div>
  </div>);
}
