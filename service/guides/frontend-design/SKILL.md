---
name: frontend-design
description: Use for any visual or UI work, such as a web page, app screen, component, landing page, dashboard, game UI, poster or restyle, so the result looks designed for its subject instead of like a generic template. Covers choosing a direction, the patterns that mark AI-made design, and checking your work with screenshots.
---

# Frontend design

Left alone, a model produces the average of every page it has seen: a centered hero, three cards with icons, a purple gradient. People recognize that look instantly and read it as low effort. Your job is to make something that could only belong to this subject.

## 1. Decide the direction before writing code

Write these down in your reply, in two or three lines, before the first file:

- **Who it's for and what they do on this screen.** A bakery's order page and a log viewer have nothing in common, so they should look nothing alike.
- **One concrete reference** outside software, chosen for the subject: a train timetable, a museum label, a seed packet, a 1970s hi-fi manual, a newspaper sports page, a lab notebook. Borrow its type, layout habits and color.
- **Type:** one display face with character and one text face. Load them from Google Fonts (`<link>` or `@import`). Good, under-used options: Fraunces, Instrument Serif, Newsreader, Libre Caslon, Bricolage Grotesque, Space Grotesk, Familjen Grotesk, Syne, Unbounded, IBM Plex Sans/Mono, JetBrains Mono, Atkinson Hyperlegible. Don't default to Inter, Roboto, Arial, Poppins or Montserrat.
- **Color:** one neutral ramp plus one accent, taken from the reference. Write them as CSS variables, ideally in `oklch()`. Use the accent on less than a tenth of the screen.

If the user gave a brand, a design system or existing styles, use those instead and skip to section 3.

## 2. Patterns that mark AI-made design

Don't use any of these unless the user asks:

- Purple, indigo or blue-to-pink gradients; gradient text; glowing blobs or orbs in the background
- A centered hero with a big headline, a subtitle and two buttons, followed by a row of three identical feature cards with an icon each
- Glassmorphism (frosted translucent cards), neon glow on dark backgrounds
- Emoji used as icons. Use inline SVG icons (Lucide, Phosphor or Heroicons paths) or none
- Every corner rounded to 16px+, soft drop shadows on every card, everything in a card
- Bento grids, testimonial carousels and logo walls when nothing calls for them
- Copy like "Unlock your potential", "Seamless", "Supercharge", "Built for the modern…", "Get started today", lorem ipsum
- Placeholder data like "John Doe", "Acme Inc", "$99/mo", "Lorem". Write realistic content for the subject: real-sounding names, prices, dates, numbers and sentences
- Fade-in-on-scroll and hover-lift animations on everything. Content hidden until it scrolls into view also stays blank in screenshots, previews and for anyone who doesn't scroll
- Perfect symmetry everywhere, with every section the same width and the same padding

## 3. Build with intent

- **Hierarchy:** one focal point per screen. Make the important thing much bigger, not a bit bigger: a 3:1 ratio between display and body sizes beats 1.3:1.
- **Type:** body text 16–18px, line length 60–75 characters, headings with tight leading (1.0–1.15) and slightly negative letter-spacing; use tabular figures (`font-variant-numeric: tabular-nums`) for numbers in tables.
- **Layout:** use a grid with a clear rhythm, and use asymmetry on purpose: a wide column beside a narrow one, a heading that hangs into the margin. Align things to shared edges. Whitespace should separate groups, not pad everything equally.
- **Surfaces:** prefer hairline borders, rules and background shifts over shadows. Pick one corner radius (0, 2, 4 or 8px) and keep it everywhere.
- **Details that show care:** `:focus-visible` styles, hover and pressed states, empty, loading and error states, a favicon, a sensible `<title>`, contrast of at least 4.5:1 for text, and a layout that works at 390px wide.
- **Motion:** at most one or two purposeful transitions (150–250ms). Respect `prefers-reduced-motion`.

## 4. Look at it, then fix it

You can see images, so check the real render instead of trusting the code. After the first working version:

1. Take screenshots at desktop and phone widths with headless Edge or Chrome (Edge is at `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` on Windows; use `google-chrome` or `chromium` elsewhere):
   ```
   msedge --headless=new --disable-gpu --hide-scrollbars --window-size=1440,1000 --screenshot=<abs path>/shot-desktop.png <page URL>
   ```
   The page URL is `file:///C:/path/to/index.html` or the dev server's address, like `http://localhost:5173`. Make the window taller (`1440,3000`) to see more of a long page. Headless browsers won't go narrower than about 500px, so for the phone view write a `shot-phone.html` next to the page containing `<body style="margin:0"><iframe src="index.html" style="width:390px;height:844px;border:0"></iframe>` (use the dev server URL as `src` if there is one) and screenshot that at `--window-size=500,844`.
2. Open each screenshot with your file reading tool and look at it.
3. Critique it honestly against sections 2 and 3: What does the eye land on first? Does any part look like a template? Is anything cramped, misaligned, too low in contrast, or broken on the phone?
4. Fix the three worst problems, take new screenshots, and look again. Do at least one full round before you call it done. Delete the screenshots and `shot-phone.html` afterwards unless the user wants them.

In your final message, say what direction you chose and why in one or two sentences.
