# Zaid Aiman — Personal Portfolio

A single-page portfolio built with **Three.js**, **TypeScript**, **Vite**, and **TailwindCSS**.

## Tech Stack

- **Three.js** — the 3D warehouse in the hero
- **TypeScript** — type-safe vanilla JS, no framework
- **Vite** — dev server and production build
- **TailwindCSS** — utility-first styling

## Features

- A live 3D warehouse in the hero that sorts its bins into the name, survives a network cut and recovers by itself
- Projects grouped by employer, with long screenshots that scroll inside their frames
- Dynamic GitHub star counts fetched from the public API
- Work experience beside a timeline drawn to scale (9 roles)
- A table of which technology was used in which role
- Open Graph, X card and structured data
- Works without WebGL, with reduced motion, and on phones

## Getting Started

### Prerequisites

- Node.js v16+
- npm

### Install

```bash
npm install
```

### Development

```bash
npm run dev        # http://localhost:3000
```

### Build

```bash
npm run build      # output → dist/
npm run preview    # preview production build locally
```

## Project Structure

```
.
├── public/
│   ├── assets/            # Screenshots, share image, favicons
│   ├── robots.txt
│   └── sitemap.xml
├── src/
│   ├── styles/
│   │   └── main.css       # Colours, type and layout
│   ├── three/
│   │   ├── sim.ts         # Warehouse logic: bins, cranes, orders
│   │   └── scene.ts       # Draws the warehouse with Three.js
│   ├── warehouse.ts       # Connects the scene to the control desk
│   └── main.ts            # App entry: screenshots, roles, stars
├── index.html             # All page content and meta tags
├── vite.config.ts
├── tailwind.config.js
├── Dockerfile
├── deploy.sh             # Build and run on a server over SSH
└── nginx.conf
```

## Deploy

Builds the image on a server over SSH and swaps it into the `profile-app` container. A replaced container keeps its port,
networks, labels and restart policy, and comes back by itself if the new one does not answer.

```bash
bash deploy.sh user@host              # replace the running container
PORT=8080 bash deploy.sh user@host    # first deploy, or change the port
```

## Updating the share image

Link previews are cached by image URL. When you change the picture, save it under a new file name in
`public/assets/` and update the name in `index.html` (`og:image`, `og:image:secure_url`, `twitter:image` and the
structured data) and `public/sitemap.xml`. It should be 1200 x 630 and under 300 KB, so WhatsApp shows it.

## Browser Support

- Chrome/Edge (latest)
- Firefox (latest)
- Safari (latest)
- Mobile browsers (iOS Safari, Chrome Mobile)

## Performance

- Minified build size: ~200KB (gzipped ~60KB)
- 60 FPS animations on modern devices
- GPU-accelerated rendering

## License

Personal use - feel free to customize for your own portfolio.

## Credits

Inspired by the creative and technical excellence of [Active Theory](https://activetheory.net)
