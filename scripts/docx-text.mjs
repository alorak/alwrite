// Prints the text of a DOCX, one paragraph per line, or with --added what was added while
// changes were tracked, after the name of who did it. For the smoke tests.
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";

const document = strFromU8(unzipSync(readFileSync(process.argv[2]))["word/document.xml"]);
const words = (xml) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]).join("");
if (process.argv.includes("--added")) {
  for (const [insertion, attributes] of document.matchAll(/<w:ins( [^>]*[^/])>.*?<\/w:ins>/gs)) console.log(`${/w:author="([^"]*)"/.exec(attributes)?.[1]}: ${words(insertion)}`);
} else for (const [paragraph] of document.matchAll(/<w:p[ >].*?<\/w:p>/gs)) {
  console.log(words(paragraph));
}
