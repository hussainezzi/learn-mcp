// Lets the Worker import a built widget page as a string with Vite's ?raw suffix (src/widgets.ts).
declare module "*.html?raw" {
  const html: string;
  export default html;
}

// Lets the Worker import a skill file (SKILL.md) as a string with Vite's ?raw suffix (src/skills.ts).
declare module "*.md?raw" {
  const text: string;
  export default text;
}
