import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative asset paths, because GitHub Pages serves the site from /satisbuilder/ and not from the root.
export default defineConfig({ base: './', plugins: [react()] })
