import { useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LocateFixed, ShieldCheck, Truck } from "lucide-react";
import { Link, useLocation as useRouteLocation, useNavigate } from "react-router-dom";
import { api, setToken } from "../api";
import { useResource } from "../hooks/useResource";
import { Brand, Button, Field, Notice, Select } from "../ui/Kit";
import { ThemeToggle } from "../ui/Theme";

const names = { users: "Customer", captains: "Captain", admins: "Admin" };

export default function AuthPage({ portal, register = false }) {
  const navigate = useNavigate();
  const destination = useRouteLocation().state?.from;
  const captainSignup = portal === "captains" && register;
  const { data: branchData, error: branchError, loading: loadingBranches, refresh: retryBranches } = useResource(captainSignup ? "/captains/get-branches" : null);
  const [address, setAddress] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [locationError, setLocationError] = useState("");
  const role = names[portal];

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    const body = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const { token } = await api(`/${portal}/${register ? "register" : "login"}`, { method: "POST", body, token: null });
      setToken(token);
      navigate(typeof destination === "string" && destination.startsWith(`/${portal}/`)
        ? destination : `/${portal}/home`, { replace: true });
    } catch (error) {
      setFailure(!register && error.status === 401
        ? { message: `Use the email and password for your ${role.toLowerCase()} account.` }
        : error);
    } finally {
      setBusy(false);
    }
  };

  const useLocation = () => {
    setLocationError("");
    if (!window.isSecureContext) {
      setLocationError("Open the site on localhost or HTTPS to use location, or enter your address manually.");
      return;
    }
    if (!navigator.geolocation) {
      setLocationError("This browser cannot provide your location. Enter your address manually.");
      return;
    }
    setLocationBusy(true);
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const resolved = await api(`/maps/get-address-from-coordinate?lat=${coords.latitude}&lng=${coords.longitude}`, { token: null });
        setAddress((current) => current === address ? resolved : current);
      } catch (error) {
        setLocationError(`${error.message}. Enter your address manually.`);
      } finally {
        setLocationBusy(false);
      }
    }, (error) => {
      const messages = {
        1: "Allow location for this site in your browser settings, or enter your address manually.",
        2: "Your device could not determine its location. Check device location settings or enter your address manually.",
        3: "Getting your location timed out. Try again or enter your address manually.",
      };
      setLocationError(messages[error.code] ?? "Location is unavailable. Enter your address manually.");
      setLocationBusy(false);
    }, { timeout: 12000 });
  };

  const errorFor = (name) => failure?.fields?.[name];
  return <div className="auth-shell">
    <div className="auth-content"><header className="auth-header"><Brand /><ThemeToggle /></header>
      <main className="auth-main" id="main-content">
        <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to home</Link>
        <p className="eyebrow">{role} portal</p>
        <h1>{register ? "Create your account" : portal === "users" ? "Welcome back" : `${role} sign in`}</h1>
        <p className="muted">{register ? (captainSignup ? "Set up your account to accept deliveries from your branch." : "Set up your account to book and track refills.") : "Sign in with your email and password."}</p>
        <form onSubmit={submit} className="form-stack auth-form">
          {failure && <Notice>{failure.message}</Notice>}
          {register && <div className="two-fields"><Field label="First name" name="firstName" autoComplete="given-name" error={errorFor("firstName")} required /><Field label="Last name" name="lastName" autoComplete="family-name" error={errorFor("lastName")} required /></div>}
          <Field label="Email address" type="email" name="email" autoComplete="email" error={errorFor("email")} placeholder="you@example.com" required />
          {register && <><Field label="Phone number" type="tel" name="contactNumber" autoComplete="tel" error={errorFor("contactNumber")} required />
            <Field label="Address" name="address" autoComplete="street-address" value={address} onChange={(event) => setAddress(event.target.value)} error={locationError || errorFor("address")} required />
            <Button variant="text" className="location-action" busy={locationBusy} onClick={useLocation}><LocateFixed size={17} /> Use current location</Button></>}
          {captainSignup && <>
            <Select label="Delivery branch" name="branch" defaultValue="" required disabled={loadingBranches || Boolean(branchError)} error={errorFor("branch")}
              options={[{ value: "", label: loadingBranches ? "Loading branches…" : "Select a branch" }, ...(branchData?.branches ?? []).map((branch) => ({ value: branch._id, label: branch.branchName }))]} />
            {branchError && <Notice action={<Button variant="text" onClick={retryBranches}>Retry</Button>}>{branchError.message}</Notice>}
            {!loadingBranches && !branchError && branchData?.branches?.length === 0 && <Notice>Ask an admin to add a delivery branch before creating a captain account.</Notice>}
            <Field label="Captain registration code" name="signupCode" type="password" autoComplete="off" hint="Enter the code provided by your branch if required." error={errorFor("signupCode")} />
          </>}
          <Field label="Password" name="password" type={visible ? "text" : "password"} autoComplete={register ? "new-password" : "current-password"} required minLength={register ? 6 : undefined}
            hint={register ? "Use at least six characters." : undefined} error={errorFor("password")}
            trailing={<button type="button" className="field-icon" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>} />
          <Button type="submit" busy={busy} disabled={captainSignup && !branchData?.branches?.length}>{register ? "Create account" : "Sign in"} <ArrowRight size={17} /></Button>
        </form>
        {portal === "admins" && <p className="auth-route muted">Your application operator creates admin accounts.</p>}
        {portal !== "admins" && <p className="auth-route muted">{register ? "Already have an account?" : "New here?"} <Link to={`/${portal}/${register ? "login" : "signup"}`}>{register ? "Sign in" : "Create account"}</Link></p>}
        <nav className="auth-other" aria-label="Other portals">{Object.entries(names).filter(([id]) => id !== portal).map(([id, label]) => <Link to={`/${id}/login`} key={id}>{label} sign in</Link>)}</nav>
      </main>
    </div>
    <aside className="auth-story" aria-label="About getCylinder+"><img src="/delivery-hero.webp" alt="" /><div className="auth-story-copy"><span className="tile-icon">{portal === "captains" ? <Truck /> : <ShieldCheck />}</span><h2>Every refill, accounted for.</h2><p>Booking, live delivery updates and verified payments in one place.</p></div></aside>
  </div>;
}
