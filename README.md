# Hard Braking + Acceleration Dashboard

This is a Vite + React single-page app. Its basemaps use Esri's public Dark Gray Canvas, OpenStreetMap Standard, and Esri World Imagery services. CARTO tiles and the AI Studio import map have been removed.

## Run locally

Prerequisite: Node.js.

```sh
npm install
npm run dev
```

## Build and deploy

Create a production build with `npm run build`; Vite writes the deployable site to `dist/`.

Cloudflare Pages is a good fit for a new public URL because this app is a static Vite site. Set the build command to `npm run build` and the output directory to `dist`. Cloudflare provides a `*.pages.dev` URL, and a custom domain can be connected later. Netlify is also suitable if drag-and-drop deployment is preferred.

The app still uses its existing Supabase project for cloud project sharing. Local project storage works in the browser. Keep the Supabase anonymous key restricted with appropriate Supabase policies; never put a service-role key in this frontend.
