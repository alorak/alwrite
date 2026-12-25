// Prints the text of a DOCX, one paragraph per line. For the smoke tests.
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";

const document = strFromU8(unzipSync(readFileSync(process.argv[2]))["word/document.xml"]);
for (const [paragraph] of document.matchAll(/<w:p[ >].*?<\/w:p>/gs)) {
  console.log([...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]).join(""));
}
