// Lets tests import a text file as a string with Vite's ?raw suffix (test/embed.test.ts).
declare module "*.md?raw" {
  const text: string;
  export default text;
}
