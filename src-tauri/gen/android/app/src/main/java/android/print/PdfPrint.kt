// In this package because the constructors of the two callbacks are not public in the SDK, although
// every Android lets apps use them. Should one ever refuse, DocumentsPlugin falls back to the panel.
package android.print

import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import java.io.File

/** Lets a print adapter write into a file instead of sending its pages to a printer. */
object PdfPrint {
    fun write(adapter: PrintDocumentAdapter, attributes: PrintAttributes, file: File, done: (String?) -> Unit) {
        val end = { error: CharSequence? ->
            adapter.onFinish()
            done(error?.toString())
        }
        adapter.onStart()
        adapter.onLayout(null, attributes, CancellationSignal(), object : PrintDocumentAdapter.LayoutResultCallback() {
            override fun onLayoutFinished(info: PrintDocumentInfo?, changed: Boolean) = write(adapter, file, end)
            override fun onLayoutFailed(error: CharSequence?) = end(error ?: "layout")
            override fun onLayoutCancelled() = end("cancelled")
        }, Bundle())
    }

    private fun write(adapter: PrintDocumentAdapter, file: File, end: (CharSequence?) -> Unit) {
        val mode = ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_TRUNCATE or ParcelFileDescriptor.MODE_READ_WRITE
        val output = ParcelFileDescriptor.open(file, mode)
        adapter.onWrite(arrayOf(PageRange.ALL_PAGES), output, CancellationSignal(), object : PrintDocumentAdapter.WriteResultCallback() {
            override fun onWriteFinished(pages: Array<PageRange>?) = close(null)
            override fun onWriteFailed(error: CharSequence?) = close(error ?: "write")
            override fun onWriteCancelled() = close("cancelled")
            private fun close(error: CharSequence?) {
                output.close()
                end(error)
            }
        })
    }
}
