import { ArrowDown, ArrowRight, CircleHelp, ClipboardCheck, CreditCard, ExternalLink, MapPin, PackageCheck, ShieldCheck, Truck } from "lucide-react";
import { Link } from "react-router-dom";
import { ActionLink, Brand } from "../ui/Kit";
import { ThemeToggle } from "../ui/Theme";

const benefits = [
  { icon: PackageCheck, title: "Book in minutes", copy: "See the current cylinder price and book for your registered delivery address." },
  { icon: MapPin, title: "Know where it is", copy: "Follow your captain’s location as it’s shared during your delivery." },
  { icon: CreditCard, title: "Pay after handover", copy: "Share your delivery code at the door, then pay online through Razorpay." },
];
const steps = [
  ["Place your order", "Sign in, review the current price and confirm the delivery address."],
  ["Follow your delivery", "Open your order to see the latest status and your captain’s shared location."],
  ["Confirm and pay", "Verify handover using your delivery code and complete your payment."],
];
const faq = [
  ["How do I book a cylinder?", "Create a customer account, then select Book cylinder on your dashboard. Your account is matched to a delivery branch based on your address."],
  ["Where is my delivery code?", "Your six-digit code appears on the active order and tracking page while a delivery is pending. Share it with your captain when you receive the cylinder."],
  ["Can I cancel a booking?", "You can cancel a pending delivery from the active order card. Once handover is verified, the order moves to payment."],
  ["When is payment due?", "Payment becomes available after your captain verifies the delivery code. Your receipt status updates when payment is confirmed."],
];
const email = import.meta.env.VITE_SUPPORT_EMAIL;
const phone = import.meta.env.VITE_SUPPORT_PHONE;

export default function Welcome() {
  return <div className="public-page">
    <a href="#main-content" className="skip-link">Skip to content</a>
    <header className="public-header"><div className="site-width public-nav">
      <Brand />
      <nav aria-label="Site navigation"><a href="#how-it-works">How it works</a><a href="#delivery-safety">Delivery &amp; safety</a><a href="#faq">FAQ</a></nav>
      <div className="actions public-actions"><ThemeToggle /><Link className="public-sign-in" to="/users/login">Sign in</Link><ActionLink to="/users/signup">Get started <ArrowRight size={16} /></ActionLink></div>
    </div></header>
    <main id="main-content">
      <section className="site-width landing-hero">
        <div className="hero-copy">
          <div className="hero-category"><span /> LPG cylinder delivery</div>
          <h1>Cooking gas, <em>at your door.</em></h1>
          <p>Book your LPG cylinder, follow the delivery and pay once it arrives. One place to manage every refill.</p>
          <div className="actions hero-actions"><ActionLink to="/users/home">Book a cylinder <ArrowRight size={18} /></ActionLink><ActionLink variant="secondary" to="/users/track-order"><MapPin size={18} /> Track order</ActionLink></div>
          <a className="hero-more" href="#how-it-works"><ArrowDown size={16} /> See how it works</a>
        </div>
      </section>
      <section className="site-width benefits" aria-label="Booking benefits">{benefits.map(({ icon: Icon, title, copy }) => <article key={title}><span className="tile-icon"><Icon size={21} /></span><h2>{title}</h2><p className="muted">{copy}</p></article>)}</section>
      <section className="section-band" id="how-it-works"><div className="site-width">
        <div className="section-intro"><p className="eyebrow">How it works</p><h2>From booking to handover</h2></div>
        <ol className="public-steps">{steps.map(([title, content], index) => <li key={title}><span className="step-index">{index + 1}</span><h3>{title}</h3><p>{content}</p></li>)}</ol>
      </div></section>
      <section id="delivery-safety" className="site-width safety-section">
        <div className="section-intro"><span className="tile-icon"><ShieldCheck size={23} /></span><h2>Delivery &amp; safety</h2><p>Check your cylinder at handover and follow your LPG provider’s handling guidance.</p></div>
        <div className="safety-list"><div><ClipboardCheck size={20} /><p>Check the seal and cylinder condition before accepting the refill.</p></div><div><Truck size={20} /><p>Keep the cylinder upright in a ventilated area, away from heat or open flames.</p></div><a href="https://www.pmuy.gov.in/docs/Consumer_Guidance.pdf" target="_blank" rel="noreferrer">Read LPG consumer safety guidance <ExternalLink size={15} /></a></div>
      </section>
      <section className="section-band" id="faq"><div className="site-width faq-layout"><div className="section-intro"><CircleHelp size={24} /><h2>Frequently asked questions</h2></div><div className="faq-list">{faq.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div></div></section>
    </main>
    <footer className="public-footer"><div className="site-width footer-content"><div><Brand /><p className="muted">LPG booking and delivery management.</p></div>
      <nav aria-label="Portal links"><Link to="/users/signup">Create account</Link><Link to="/captains/login">Captain portal</Link><Link to="/admins/login">Admin workspace</Link></nav>
      {(email || phone) && <div><strong>Contact</strong>{email && <a href={`mailto:${email}`}>{email}</a>}{phone && <a href={`tel:${phone}`}>{phone}</a>}</div>}
    </div></footer>
  </div>;
}
