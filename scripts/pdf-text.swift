// Prints how many pages a PDF has and its text, on one line.
import PDFKit

guard let document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])) else {
    print("no PDF")
    exit(1)
}
print("\(document.pageCount) pages:", (document.string ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " "))
