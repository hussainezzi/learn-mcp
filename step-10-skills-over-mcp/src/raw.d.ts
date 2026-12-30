// Lets the Worker import a built widget page as a string with Vite's ?raw suffix (src/widgets.ts).
declare module "*.html?raw" {
  const html: string;
  export default html;
}
