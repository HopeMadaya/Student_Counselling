import { Link } from 'react-router-dom';
import '../styles/landing.css';

const supportSteps = [
  {
    number: '01',
    title: 'Choose a time',
    description: 'Search for a time that works and see which counsellors are available.',
  },
  {
    number: '02',
    title: 'Make your request',
    description: 'Choose a counsellor and share only the details you want them to know.',
  },
  {
    number: '03',
    title: 'Meet with your counsellor',
    description: 'Check your dashboard for updates and join your secure session when it is time.',
  },
];

export default function Landing() {
  return (
    <div className="landing-page" id="top">
      <header className="landing-header">
        <Link className="landing-brand" to="/" aria-label="UCU Tele-Counselling home">
          <img src="/ucu-logo.png" alt="" />
          <span><strong>UCU</strong><small>Tele-Counselling</small></span>
        </Link>
        <nav className="landing-nav" aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#your-privacy">Your privacy</a>
          <Link className="landing-signin" to="/login">Sign in</Link>
          <Link className="btn btn-gold" to="/login">Find support</Link>
        </nav>
      </header>

      <main>
        <section className="landing-hero" aria-labelledby="landing-heading">
          <div className="landing-hero-content">
            <p className="landing-eyebrow">Uganda Christian University · Mukono</p>
            <h1 id="landing-heading">You don’t have to figure it out alone.</h1>
            <p className="landing-hero-copy">
              A welcoming place for UCU students to connect with a counsellor, find a time that works, and take their next step.
            </p>
            <div className="landing-hero-actions">
              <Link className="btn btn-gold" to="/login">Find support</Link>
              <a className="landing-secondary-action" href="#how-it-works">See how it works <span aria-hidden="true">↓</span></a>
            </div>
            <p className="landing-hero-trust">Private appointments <span aria-hidden="true">·</span> Secure voice and video <span aria-hidden="true">·</span> Student-centred support</p>
          </div>
          <aside className="landing-hero-note">
            <span className="landing-note-icon" aria-hidden="true">✦</span>
            <p className="landing-note-label">A space to pause</p>
            <p>Take things one conversation at a time.</p>
          </aside>
        </section>

        <section className="landing-how" id="how-it-works" aria-labelledby="how-heading">
          <div className="landing-section-heading">
            <p className="landing-eyebrow">A simple first step</p>
            <h2 id="how-heading">Support, at your pace.</h2>
            <p>From finding a time to meeting your counsellor, we make the next step clear.</p>
          </div>
          <div className="landing-step-grid">
            {supportSteps.map((step) => (
              <article className="landing-step-card" key={step.number}>
                <span className="landing-step-number">{step.number}</span>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-privacy" id="your-privacy" aria-labelledby="privacy-heading">
          <div className="privacy-mark" aria-hidden="true">✳</div>
          <div>
            <p className="landing-eyebrow">Your wellbeing comes first</p>
            <h2 id="privacy-heading">A private space to talk.</h2>
            <p>Your optional note is shared with your assigned counsellor. Counselling sessions are not recorded.</p>
          </div>
          <Link to="/register" className="landing-privacy-link">Create a student account <span aria-hidden="true">→</span></Link>
        </section>
      </main>

      <footer className="landing-footer">
        <span>Uganda Christian University · Mukono</span>
        <span>UCU Tele-Counselling</span>
        <Link to="/login">Student sign in</Link>
      </footer>
    </div>
  );
}
