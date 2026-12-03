import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { Pool } from "pg";

const {
  DATABASE_URL,
  PUBLIC_BACKEND_URL,
  FRONTEND_ORIGIN,
  PORT = 8080,
  NODE_ENV = "development",
} = process.env;

for (const [key, value] of Object.entries({
  DATABASE_URL,
  PUBLIC_BACKEND_URL,
  FRONTEND_ORIGIN,
})) {
  if (!value) {
    throw new Error(`Missing ${key}: see .env`);
  }
}

const backendOrigin = new URL(PUBLIC_BACKEND_URL).origin;
if (NODE_ENV === "production" && !backendOrigin.startsWith("https://"))
  throw new Error("Production backend must use HTTPS");
const origins = FRONTEND_ORIGIN.split(",").map((x) => new URL(x.trim()).origin);
const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 8000,
});
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
    methods: ["POST", "GET"],
    allowedHeaders: ["Content-Type"],
  }),
);
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use("/api", (req, res, next) => {
  if (req.method === "POST" && req.path === "/register") {
    // Lightweight in-memory limit for local/single-instance testing. Use shared Redis/WAF in production.
    const now = Date.now(),
      key = req.ip,
      previous = throttle.get(key) || [];
    const recent = previous.filter((t) => now - t < 600000);
    if (recent.length >= 10)
      return res
        .status(429)
        .json({ error: "Too many attempts. Please retry later." });
    recent.push(now);
    throttle.set(key, recent);
  }
  next();
});
const throttle = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of throttle)
    if (now - v.at(-1) > 600000) throttle.delete(k);
}, 600000).unref();

const batches = new Set([
  "6:00 – 7:00 AM",
  "7:00 – 8:00 AM",
  "8:00 – 9:00 AM",
  "6:00 – 7:00 PM",
  "7:00 – 8:00 PM",
  "8:00 – 9:00 PM",
]);
const validId = (s) =>
  typeof s === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    s,
  );
function plainError(res, code, text) {
  return res.status(code).json({ error: text });
}

app.get("/health", (_req, res) =>
  res.json({
    ok: true,
    environment: NODE_ENV,
  }),
);
app.post("/api/register", async (req, res) => {
  const { name, age, phone, email, batch, consent } = req.body || {};
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanPhone = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
  const cleanEmail = typeof email === "string" ? email.trim() : "";
  const cleanAge = Number(age);
  if (
    cleanName.length < 2 ||
    cleanName.length > 100 ||
    !Number.isInteger(cleanAge) ||
    cleanAge < 18 ||
    cleanAge > 90 ||
    !/^[6-9]\d{9}$/.test(cleanPhone) ||
    cleanEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
    !batches.has(batch) ||
    consent !== true
  )
    return plainError(
      res,
      400,
      "Please check name, adult age, WhatsApp number, email, batch and consent.",
    );
  try {
    const registration = await pool.query(
      `INSERT INTO public.registrations(full_name,age,whatsapp_number,preferred_batch,consent_given,registration_mode) VALUES($1,$2,$3,$4,true,'free') RETURNING id`,
      [cleanName, cleanAge, `+91${cleanPhone}`, batch],
    );
    const regId = registration.rows[0].id;
    return res.status(201).json({
      confirmationUrl: `${backendOrigin}/registration/complete?id=${encodeURIComponent(regId)}`,
    });
  } catch (error) {
    console.error("Registration failed:", error.message);
    return plainError(res, 502, "Unable to complete registration right now. Please retry.");
  }
});

function renderResult(res, success) {
  res.set("Cache-Control", "no-store");
  res.set("Content-Type", "text/html; charset=utf-8");

  const groupUrl = (
    process.env.SHILPAKAR_WHATSAPP_GROUP_URL || ""
  ).trim();

  const validGroupUrl =
    /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]+$/
      .test(groupUrl);

  const whatsappMessage = encodeURIComponent(
    "Hello Sir, I have successfully completed my enrollment for the 15 Days Water Challenge."
  );

  const contactUrl =
    `https://wa.me/917400009160?text=${whatsappMessage}`;

  const title = success
    ? "Enrollment Confirmed!"
    : "Registration not confirmed";

  const content = success
    ? `
      <div class="icon success">✓</div>
      <span class="tag">REGISTRATION SUCCESSFUL</span>

      <h1>Enrollment Confirmed!</h1>

      <p>
        Congratulations! You have successfully enrolled
        in the <strong>15 Days Water Challenge.</strong>
      </p>

      <div class="details">
        <div>📅 <strong>Starts:</strong> 7 December 2026</div>
        <div>👨‍🏫 <strong>Coach:</strong> Anand</div>
        <div>🎥 <strong>Mode:</strong> Online Live Sessions</div>
        <div>✅ <strong>Status:</strong> Free Enrollment Confirmed</div>
      </div>

      <h3>What's next?</h3>
      <p>
        Join our official WhatsApp group to receive
        class links and important instructions.
      </p>

      ${validGroupUrl ? `
        <a class="btn whatsapp"
           href="${groupUrl}"
           target="_blank"
           rel="noopener noreferrer">
          Join Official WhatsApp Group →
        </a>
      ` : ""}

      <a class="btn secondary"
         href="${contactUrl}"
         target="_blank"
         rel="noopener noreferrer">
        Connect with Coach Anand
      </a>

      <p class="footer">
        Welcome to the Shilpakar Fitness family!
      </p>
    `
    : `
      <div class="icon warning">!</div>
      <h1>Registration not confirmed</h1>
      <p>
        We could not confirm your registration.
        Please contact Shilpakar Support for assistance.
      </p>
      <a class="btn"
         href="https://wa.me/917400009160">
        Contact Shilpakar Support
      </a>
    `;

  return res.status(success ? 200 : 202).send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport"
            content="width=device-width, initial-scale=1">
      <meta name="robots" content="noindex,nofollow">
      <meta name="referrer" content="no-referrer">

      <title>${title} | Shilpakar Fitness</title>

      <style>
        * {
          box-sizing: border-box;
        }

        body {
          margin: 0;
          min-height: 100vh;
          display: grid;
          place-items: center;
          padding: 24px;
          background: linear-gradient(
            145deg, #fffaf4, #ffead7
          );
          color: #3b2410;
          font-family: system-ui, sans-serif;
        }

        .card {
          width: 100%;
          max-width: 540px;
          background: #fff;
          padding: 40px 30px;
          border-radius: 28px;
          text-align: center;
          box-shadow: 0 20px 70px #d9731a20;
          animation: appear .6s ease both;
        }

        @keyframes appear {
          from {
            opacity: 0;
            transform: translateY(20px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        .icon {
          width: 82px;
          height: 82px;
          border-radius: 50%;
          display: grid;
          place-items: center;
          margin: 0 auto 20px;
          font-size: 42px;
        }

        .success {
          background: #e7f8ed;
          color: #16a34a;
        }

        .warning {
          background: #ffead6;
          color: #d9731a;
        }

        .tag {
          font-size: 11px;
          letter-spacing: 2px;
          font-weight: 700;
          color: #168c49;
        }

        h1 {
          font-family: Georgia, serif;
          font-size: clamp(28px, 6vw, 40px);
          margin: 15px 0;
        }

        h3 {
          margin-bottom: 8px;
        }

        p {
          font-size: 15px;
          line-height: 1.7;
          color: #786354;
        }

        .details {
          background: #fff8f0;
          border: 1px solid #ffe4ca;
          padding: 20px;
          margin: 24px 0;
          border-radius: 18px;
          text-align: left;
          display: grid;
          gap: 14px;
          font-size: 14px;
        }

        .btn {
          display: block;
          width: 100%;
          padding: 16px 20px;
          border-radius: 50px;
          text-decoration: none;
          font-weight: 700;
          margin-top: 12px;
          background: #f28c28;
          color: #29190d;
          transition: .2s ease;
        }

        .whatsapp {
          background: #168c49;
          color: #fff;
        }

        .secondary {
          background: #fff;
          border: 1.5px solid #168c49;
          color: #168c49;
        }

        .btn:hover {
          transform: translateY(-2px);
          box-shadow: 0 5px 20px #00000010;
        }

        .footer {
          font-size: 12px;
          margin-top: 24px;
        }

        @media (max-width: 480px) {
          .card {
            padding: 30px 20px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .card {
            animation: none;
          }

          .btn {
            transition: none;
          }
        }
      </style>
    </head>

    <body>
      <main class="card">
        ${content}
      </main>
    </body>
    </html>
  `);
}

app.get("/registration/complete", async (req, res) => {
  const id = req.query.id;
  if (!validId(id)) return renderResult(res, false);
  try {
    const record = await pool.query(
      "SELECT id FROM public.registrations WHERE id=$1 AND registration_mode='free'",
      [id],
    );
    return renderResult(res, record.rowCount === 1);
  } catch (error) {
    console.error("Registration confirmation failed:", error.message);
    return renderResult(res, false);
  }
});
app.use((_req, res) => res.sendStatus(404));
const server = app.listen(Number(PORT), () =>
  console.log(`Shilpakar API listening on ${PORT}`),
);
process.on("SIGTERM", () => {
  server.close();
  pool.end();
});
