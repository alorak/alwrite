package com.alorak.alwrite

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PdfPrint
import android.print.PrintAttributes
import android.print.PrintAttributes.MediaSize
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileNotFoundException
import kotlin.concurrent.thread
import kotlin.math.abs
import kotlin.math.roundToInt

@InvokeArg
class WatchArgs { lateinit var channel: Channel }

@InvokeArg
class UriArgs { lateinit var uri: String }

@InvokeArg
class CopyArgs { lateinit var uri: String; lateinit var path: String }

@InvokeArg
class CreateArgs { lateinit var name: String; lateinit var mime: String }

@InvokeArg
class PageArgs { var path: String? = null; var width = 595.0; var height = 842.0 }

@InvokeArg
class BarsArgs { var dark = false }

private val TYPES = arrayOf(
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/msword",
    "application/vnd.oasis.opendocument.text",
    // What other apps call a document when they do not know better. The page looks inside.
    "application/octet-stream",
)

/** The only provider whose times change exactly when a file does. Others correct them later on. */
private const val DEVICE_STORAGE = "com.android.externalstorage.documents"

/** Called by src/native.rs only: it alone knows which addresses belong to the numbers of the page. */
@TauriPlugin
class DocumentsPlugin(private val activity: Activity) : Plugin(activity) {
    private val resolver = activity.contentResolver
    private var webView: WebView? = null
    private var channel: Channel? = null

    override fun load(webView: WebView) {
        this.webView = webView
    }

    // ---- What other apps send --------------------------------------------------

    @Command
    fun watch(invoke: Invoke) {
        channel = invoke.parseArgs(WatchArgs::class.java).channel
        arrive(activity.intent)
        invoke.resolve()
    }

    @Command
    fun restored(invoke: Invoke) = invoke.resolve(JSObject().put("restored", (activity as MainActivity).restored))

    override fun onNewIntent(intent: Intent) = arrive(intent)

    private fun arrive(intent: Intent?) {
        val uris = when (intent?.action) {
            Intent.ACTION_VIEW, Intent.ACTION_EDIT -> listOfNotNull(intent.data)
            Intent.ACTION_SEND -> listOfNotNull(stream(intent))
            Intent.ACTION_SEND_MULTIPLE -> streams(intent)
            else -> emptyList()
        // Nobody else may point at files of our own.
        }.filter { it.scheme == "content" && it.authority?.startsWith(activity.packageName) == false }
        if (uris.isEmpty()) return
        thread {
            keep(uris)
            val found = uris.map { uri -> runCatching { describe(uri) }.getOrElse { JSObject().put("uri", uri.toString()).put("name", uri.lastPathSegment ?: "") } }
            channel?.send(JSObject().put("files", JSArray(found)))
        }
    }

    @Suppress("DEPRECATION")
    private fun stream(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streams(intent: Intent): List<Uri> =
        (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)) ?: emptyList()

    // ---- Choosing ----------------------------------------------------------------

    @Command
    fun pick(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, TYPES).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        startActivityForResult(invoke, intent, "chosen")
    }

    @Command
    fun create(invoke: Invoke) {
        val args = invoke.parseArgs(CreateArgs::class.java)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(args.mime).putExtra(Intent.EXTRA_TITLE, args.name)
        startActivityForResult(invoke, intent, "chosen")
    }

    @ActivityCallback
    fun chosen(invoke: Invoke, result: ActivityResult) {
        val data = result.data?.takeIf { result.resultCode == Activity.RESULT_OK }
        val several = data?.clipData
        val uris = if (several != null) (0 until several.itemCount).mapNotNull { several.getItemAt(it).uri } else listOfNotNull(data?.data)
        answer(invoke) {
            keep(uris)
            JSObject().put("files", JSArray(uris.map(::describe)))
        }
    }

    /** Asks to keep the right to these files after the app has ended. Most attachments do not allow it. */
    private fun keep(uris: List<Uri>) {
        val read = Intent.FLAG_GRANT_READ_URI_PERMISSION
        for (uri in uris) for (rights in listOf(read or Intent.FLAG_GRANT_WRITE_URI_PERMISSION, read)) {
            if (runCatching { resolver.takePersistableUriPermission(uri, rights) }.isSuccess) break
        }
    }

    @Command
    fun release(invoke: Invoke) {
        val uri = Uri.parse(invoke.parseArgs(UriArgs::class.java).uri)
        for (rights in listOf(Intent.FLAG_GRANT_READ_URI_PERMISSION, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
            runCatching { resolver.releasePersistableUriPermission(uri, rights) }
        }
        invoke.resolve()
    }

    // ---- Reading and writing -------------------------------------------------------

    @Command
    fun describe(invoke: Invoke) {
        val uri = Uri.parse(invoke.parseArgs(UriArgs::class.java).uri)
        answer(invoke) { describe(uri) }
    }

    @Command
    fun read(invoke: Invoke) {
        val args = invoke.parseArgs(CopyArgs::class.java)
        val uri = Uri.parse(args.uri)
        answer(invoke) {
            val found = describe(uri)
            val input = resolver.openInputStream(uri) ?: throw FileNotFoundException(args.uri)
            input.use { from -> File(args.path).outputStream().use { from.copyTo(it) } }
            found
        }
    }

    @Command
    fun write(invoke: Invoke) {
        val args = invoke.parseArgs(CopyArgs::class.java)
        val uri = Uri.parse(args.uri)
        answer(invoke) {
            // The old content has to go first, or the end of a longer document would stay.
            val output = runCatching { resolver.openOutputStream(uri, "wt") }.getOrElse { resolver.openOutputStream(uri, "rwt") }
                ?: throw FileNotFoundException(args.uri)
            output.use { to -> File(args.path).inputStream().use { it.copyTo(to) } }
            describe(uri)
        }
    }

    /** Only for a file that create() has just made. */
    @Command
    fun remove(invoke: Invoke) {
        val uri = Uri.parse(invoke.parseArgs(UriArgs::class.java).uri)
        answer(invoke) {
            DocumentsContract.deleteDocument(resolver, uri)
            JSObject()
        }
    }

    /** Fails when the file is gone or no longer ours to read. */
    private fun describe(uri: Uri): JSObject {
        var name: String? = null
        var size = 0L
        var modified = 0L
        var flags: Long? = null
        resolver.query(uri, null, null, null, null)?.use { row ->
            if (!row.moveToFirst()) throw FileNotFoundException(uri.toString())
            fun at(column: String) = row.getColumnIndex(column).takeIf { it >= 0 && !row.isNull(it) }
            name = at(OpenableColumns.DISPLAY_NAME)?.let(row::getString)
            size = at(OpenableColumns.SIZE)?.let(row::getLong) ?: 0
            modified = at(Document.COLUMN_LAST_MODIFIED)?.let(row::getLong) ?: 0
            flags = at(Document.COLUMN_FLAGS)?.let(row::getLong)
        } ?: throw FileNotFoundException(uri.toString())
        val mayWrite = activity.checkCallingOrSelfUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == android.content.pm.PackageManager.PERMISSION_GRANTED
        return JSObject()
            .put("uri", uri.toString())
            .put("name", name ?: uri.lastPathSegment ?: "")
            .put("folder", folder(uri))
            .put("writable", mayWrite && (flags?.let { it and Document.FLAG_SUPPORTS_WRITE.toLong() != 0L } ?: true))
            .put("lasting", resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission })
            .put("modified", if (uri.authority == DEVICE_STORAGE) modified else 0)
            .put("size", size)
    }

    /** Something to tell files of the same name apart: a folder of the device or the app it belongs to. */
    private fun folder(uri: Uri): String {
        if (uri.authority == DEVICE_STORAGE && DocumentsContract.isDocumentUri(activity, uri)) {
            return DocumentsContract.getDocumentId(uri).substringAfter(':').substringBeforeLast('/', "")
        }
        val packages = activity.packageManager
        return uri.authority?.let { packages.resolveContentProvider(it, 0) }?.loadLabel(packages)?.toString() ?: ""
    }

    /** Works beside the screen, as the file may have to come from far away. */
    private fun answer(invoke: Invoke, work: () -> JSObject) {
        thread {
            try {
                invoke.resolve(work())
            } catch (error: Exception) {
                invoke.reject(error.localizedMessage ?: error.javaClass.simpleName)
            }
        }
    }

    // ---- Printing --------------------------------------------------------------------

    /** The usual papers have names, which printers ask for. */
    private fun attributes(args: PageArgs): PrintAttributes {
        val (width, height) = listOf(args.width, args.height).map { (it * 1000 / 72).roundToInt() } // Points to thousandths of an inch
        val known = listOf(MediaSize.ISO_A4, MediaSize.NA_LETTER, MediaSize.NA_LEGAL, MediaSize.ISO_A3, MediaSize.ISO_A5, MediaSize.ISO_B5, MediaSize.NA_TABLOID)
            .flatMap { listOf(it.asPortrait(), it.asLandscape()) }
            .find { abs(it.widthMils - width) < 60 && abs(it.heightMils - height) < 60 }
        return PrintAttributes.Builder()
            .setMediaSize(known ?: MediaSize("document", "document", width, height))
            .setResolution(PrintAttributes.Resolution("default", "default", 600, 600))
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
            .build()
    }

    @Command
    fun pdf(invoke: Invoke) {
        val args = invoke.parseArgs(PageArgs::class.java)
        activity.runOnUiThread {
            try {
                PdfPrint.write(webView!!.createPrintDocumentAdapter(title()), attributes(args), File(args.path!!)) { error ->
                    if (error == null) invoke.resolve() else invoke.reject(error)
                }
            } catch (error: Throwable) { // Also a class or method that Android no longer shows to apps.
                invoke.reject(error.toString())
            }
        }
    }

    private fun title() = webView?.title?.substringBefore(" – alwrite")?.ifBlank { null } ?: "alwrite"

    @Command
    fun print(invoke: Invoke) {
        val args = invoke.parseArgs(PageArgs::class.java)
        activity.runOnUiThread {
            try {
                val pages = webView!!.createPrintDocumentAdapter(title())
                // Tells when the panel is closed; until then it may ask for the pages again.
                val told = object : PrintDocumentAdapter() {
                    override fun onStart() = pages.onStart()
                    override fun onLayout(old: PrintAttributes?, new: PrintAttributes?, signal: CancellationSignal?, callback: LayoutResultCallback?, extras: Bundle?) =
                        pages.onLayout(old, new, signal, callback, extras)
                    override fun onWrite(ranges: Array<PageRange>?, output: ParcelFileDescriptor?, signal: CancellationSignal?, callback: WriteResultCallback?) =
                        pages.onWrite(ranges, output, signal, callback)
                    override fun onFinish() {
                        pages.onFinish()
                        invoke.resolve()
                    }
                }
                (activity.getSystemService(Context.PRINT_SERVICE) as PrintManager).print(title(), told, attributes(args))
            } catch (error: Exception) {
                invoke.reject(error.localizedMessage ?: error.javaClass.simpleName)
            }
        }
    }

    // ---- The app itself ------------------------------------------------------------------

    /** The bars around the page look like its own top bar (--al-surface in styles.css). */
    @Command
    fun bars(invoke: Invoke) {
        val dark = invoke.parseArgs(BarsArgs::class.java).dark
        activity.runOnUiThread {
            activity.window.decorView.setBackgroundColor(ContextCompat.getColor(activity, if (dark) R.color.surface_dark else R.color.surface_light))
            WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
            invoke.resolve()
        }
    }

    @Command
    fun leave(invoke: Invoke) {
        activity.runOnUiThread { activity.moveTaskToBack(true) }
        invoke.resolve()
    }
}
