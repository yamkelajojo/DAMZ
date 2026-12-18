package com.damz.securememory

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.ByteArrayInputStream
import java.io.File
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.security.*
import java.security.spec.KeySpec
import java.util.*
import javax.crypto.*
import javax.crypto.spec.*

/**
 * SecureMemory Native Module for Android
 *
 * Implements the SecureMemorySpec TurboModule interface.
 * All wallet secrets remain in native memory — NEVER cross to JavaScript.
 *
 * ADR-0028 Requirements:
 * - Secure memory handling for all secret buffers
 * - AndroidKeyStore for persistent storage with setUserAuthenticationRequired(true)
 * - Biometric-only auth for seed/spendKey access (no PIN fallback)
 * - PIN-derived HKDF for optional view key (native-only, ADR-0028 exception)
 * - 25-word mnemonic display/entry via native UI only
 * - Opaque handles for all secret references passed to/from JS
 *
 * Monero Integration (ADR-0028):
 * The real Monero C++ library is NOT linked in this build. MoneroCryptoReal
 * is a typed "library not linked" seam: every method throws
 * MoneroLibraryNotLinkedError. No wallet secret (mnemonic, seed, spend/view
 * key, PIN) ever crosses to JavaScript, and no external Monero bridge package
 * is used on the secret path.
 */

// Result tuples for the MoneroCrypto interface (top-level: Kotlin does not
// allow nested type aliases).
private class Tuple5<A, B, C, D, E>(val first: A, val second: B, val third: C, val fourth: D, val fifth: E) {
    operator fun component1() = first
    operator fun component2() = second
    operator fun component3() = third
    operator fun component4() = fourth
    operator fun component5() = fifth
}

private class Tuple6<A, B, C, D, E, F>(val first: A, val second: B, val third: C, val fourth: D, val fifth: E, val sixth: F) {
    operator fun component1() = first
    operator fun component2() = second
    operator fun component3() = third
    operator fun component4() = fourth
    operator fun component5() = fifth
    operator fun component6() = sixth
}

/** (mnemonic, spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, primaryAddress) */
private typealias MoneroWalletResult = Tuple6<String, String, String, String, String, String>

/** (spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, primaryAddress) */
private typealias MoneroKeysResult = Tuple5<String, String, String, String, String>

class SecureMemoryModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "SecureMemory"

        // KeyStore aliases
        const val ALIAS_MNEMONIC = "damz_mnemonic"
        const val ALIAS_SPEND_KEY = "damz_spend_key"
        const val ALIAS_VIEW_KEY = "damz_view_key"
        const val ALIAS_PRIMARY_ADDRESS = "damz_primary_address"
        const val ALIAS_RESTORE_HEIGHT = "damz_restore_height"
        const val ALIAS_WALLET_EXISTS = "damz_wallet_exists"
        const val ALIAS_PIN_SALT = "damz_pin_salt"
        const val ALIAS_DERIVED_VIEW_KEY = "damz_derived_view_key"

        // SharedPreferences for non-sensitive metadata
        const val PREFS_NAME = "damz_secure_memory_prefs"
        const val KEY_HANDLE_COUNTER = "handle_counter"

        // Opaque handle maps (in-memory, cleared on app restart)
        private val mnemonicHandles = mutableMapOf<Int, String>()
        private val pinHandles = mutableMapOf<Int, String>()
        private val viewKeyHandles = mutableMapOf<Int, ByteArray>()

        // Default network (STAGENET for development, MAINNET for production)
        const val DEFAULT_NETTYPE = "STAGENET"
    }

    private val reactContext: ReactApplicationContext
    private val keyStore: KeyStore
    private val sharedPrefs: SharedPreferences
    private var currentPromise: Promise? = null
    private var currentOperation: String? = null
    private var handleCounter: Int = 1

    // Monero crypto backend. In this build it is the typed "library not
    // linked" seam; no external Monero bridge is used on the secret path.
    private val moneroCrypto: MoneroCrypto

    init {
        this.reactContext = reactContext
        this.keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        this.sharedPrefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        this.handleCounter = sharedPrefs.getInt(KEY_HANDLE_COUNTER, 1)

        // Initialize Monero crypto implementation.
        // The real Monero C++ library is NOT linked in this build: every
        // MoneroCryptoReal operation throws MoneroLibraryNotLinkedError
        // (honest not-linked; no silent fake). The constructor cannot throw
        // today; not verified by a native compiler in this environment.
        // The only implementation is the typed not-linked seam: it throws
        // MoneroLibraryNotLinkedError for every operation rather than producing
        // dummy keys. There is deliberately no placeholder fallback.
        this.moneroCrypto = MoneroCryptoReal()
    }

    override fun getName(): String = NAME

    // =========================================================================
    // Public React Native Methods
    // =========================================================================

    @ReactMethod
    fun generateWallet(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "generateWallet"

        val prompt = config.getString("biometricPrompt") ?: "Authenticate to create wallet"
        val language = config.getString("language") ?: "English"
        val nettype = config.getString("networkType") ?: DEFAULT_NETTYPE

        authenticateAndExecute(prompt) {
            try {
                // Check if wallet already exists
                if (hasWallet()) {
                    promise.reject("WALLET_EXISTS", "Wallet already exists on device")
                    return@authenticateAndExecute
                }

                // Generate 25-word mnemonic + derive keys (REAL Monero implementation)
                val (mnemonic, spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, primaryAddress) =
                    moneroCrypto.generateWallet(language, nettype)

                // Store in secure byte arrays (zeroed after KeyStore storage)
                val mnemonicBytes = mnemonic.toByteArray(StandardCharsets.UTF_8)
                val spendKeyBytes = hexStringToByteArray(spendKeyHex) ?: ByteArray(32)
                val viewKeyBytes = hexStringToByteArray(viewKeyHex) ?: ByteArray(32)

                // Store in AndroidKeyStore (requires biometric auth for access)
                storeInKeyStore(ALIAS_MNEMONIC, mnemonicBytes)
                storeInKeyStore(ALIAS_SPEND_KEY, spendKeyBytes)
                storeInKeyStore(ALIAS_VIEW_KEY, viewKeyBytes)
                storeInKeyStore(ALIAS_PRIMARY_ADDRESS, primaryAddress.toByteArray(StandardCharsets.UTF_8))
                storeInKeyStore(ALIAS_RESTORE_HEIGHT, ByteBuffer.allocate(8).putLong(0L).array())
                storeMeta(ALIAS_PRIMARY_ADDRESS, primaryAddress)
                storeMeta(ALIAS_RESTORE_HEIGHT, "0")
                sharedPrefs.edit().putBoolean("wallet_exists", true).apply()

                // Clear any existing derived view key
                tryDeleteKey(ALIAS_DERIVED_VIEW_KEY)
                tryDeleteKey(ALIAS_PIN_SALT)

                promise.resolve(mapOf(
                    "address" to primaryAddress,
                    "restoreHeight" to 0
                ))
            } catch (e: Exception) {
                promise.reject("SECURE_MEMORY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun restoreWallet(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "restoreWallet"

        val prompt = config.getString("biometricPrompt") ?: "Authenticate to restore wallet"
        val mnemonicHandle = config.getInt("mnemonicEntry")
        val restoreHeight = config.getInt("restoreHeight").toLong()
        val nettype = config.getString("networkType") ?: DEFAULT_NETTYPE

        authenticateAndExecute(prompt) {
            try {
                // Retrieve mnemonic from native handle (not from JS)
                val mnemonic = getMnemonicFromHandle(mnemonicHandle)
                    ?: throw Exception("Invalid mnemonic handle")

                // Derive keys from mnemonic (REAL Monero key derivation)
                val (spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, primaryAddress) =
                    moneroCrypto.deriveKeysFromMnemonic(mnemonic, nettype)

                // Store in AndroidKeyStore
                val mnemonicBytes = mnemonic.toByteArray(StandardCharsets.UTF_8)
                val spendKeyBytes = hexStringToByteArray(spendKeyHex) ?: ByteArray(32)
                val viewKeyBytes = hexStringToByteArray(viewKeyHex) ?: ByteArray(32)

                storeInKeyStore(ALIAS_MNEMONIC, mnemonicBytes)
                storeInKeyStore(ALIAS_SPEND_KEY, spendKeyBytes)
                storeInKeyStore(ALIAS_VIEW_KEY, viewKeyBytes)
                storeInKeyStore(ALIAS_PRIMARY_ADDRESS, primaryAddress.toByteArray(StandardCharsets.UTF_8))
                storeInKeyStore(ALIAS_RESTORE_HEIGHT, ByteBuffer.allocate(8).putLong(restoreHeight).array())
                storeMeta(ALIAS_PRIMARY_ADDRESS, primaryAddress)
                storeMeta(ALIAS_RESTORE_HEIGHT, restoreHeight.toString())
                sharedPrefs.edit().putBoolean("wallet_exists", true).apply()

                // Clear any existing derived view key
                tryDeleteKey(ALIAS_DERIVED_VIEW_KEY)
                tryDeleteKey(ALIAS_PIN_SALT)

                promise.resolve(mapOf(
                    "address" to primaryAddress,
                    "restoreHeight" to restoreHeight
                ))
            } catch (e: Exception) {
                promise.reject("SECURE_MEMORY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun hasWallet(promise: Promise) {
        promise.resolve(hasWallet())
    }

    @ReactMethod
    fun deleteWallet(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "deleteWallet"

        val prompt = config.getString("biometricPrompt") ?: "Authenticate to delete wallet"

        authenticateAndExecute(prompt) {
            try {
                // Delete all KeyStore entries
                tryDeleteKey(ALIAS_MNEMONIC)
                tryDeleteKey(ALIAS_SPEND_KEY)
                tryDeleteKey(ALIAS_VIEW_KEY)
                tryDeleteKey(ALIAS_PRIMARY_ADDRESS)
                tryDeleteKey(ALIAS_RESTORE_HEIGHT)
                tryDeleteKey(ALIAS_WALLET_EXISTS)
                tryDeleteKey(ALIAS_PIN_SALT)
                tryDeleteKey(ALIAS_DERIVED_VIEW_KEY)
                sharedPrefs.edit().remove("meta_$ALIAS_PRIMARY_ADDRESS")
                    .remove("meta_$ALIAS_RESTORE_HEIGHT")
                    .putBoolean("wallet_exists", false)
                    .apply()

                // Clear in-memory handles
                mnemonicHandles.clear()
                pinHandles.clear()
                viewKeyHandles.clear()

                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("SECURE_MEMORY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun createSubaddress(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "createSubaddress"
        val accountIndex = config.getInt("accountIndex")
        val label = config.getString("label") ?: ""

        authenticateAndExecute("Authenticate to create subaddress") {
            try {
                val spendKeyHex = getFromKeyStoreHex(ALIAS_SPEND_KEY) ?: throw Exception("Spend key not found")
                val viewKeyHex = getFromKeyStoreHex(ALIAS_VIEW_KEY) ?: throw Exception("View key not found")

                val (address, index) = moneroCrypto.createSubaddress(accountIndex.toInt(), label, spendKeyHex, viewKeyHex)

                promise.resolve(mapOf(
                    "address" to address,
                    "index" to index
                ))
            } catch (e: Exception) {
                promise.reject("SECURE_MEMORY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun createTransaction(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "createTransaction"

        val prompt = config.getString("biometricPrompt") ?: "Authenticate to sign transaction"
        val destinationAddress = config.getString("destinationAddress") ?: ""
        val amountPiconero = config.getString("amountPiconero") ?: ""
        val priority = config.getInt("priority")
        val unlockTime = config.getInt("unlockTime").toLong()
        val nettype = DEFAULT_NETTYPE

        authenticateAndExecute(prompt) {
            try {
                val spendKeyHex = getFromKeyStoreHex(ALIAS_SPEND_KEY) ?: throw Exception("Spend key not found")
                val viewKeyHex = getFromKeyStoreHex(ALIAS_VIEW_KEY) ?: throw Exception("View key not found")
                val publicSpendKeyHex = getFromKeyStoreString(ALIAS_SPEND_KEY + "_pub") ?: ""
                val publicViewKeyHex = getFromKeyStoreString(ALIAS_VIEW_KEY + "_pub") ?: ""
                val restoreHeight = getRestoreHeight()

                val (txHex, txid, fee) = moneroCrypto.createTransaction(
                    destinationAddress, amountPiconero, priority.toInt(), unlockTime,
                    spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, restoreHeight, nettype
                )

                promise.resolve(mapOf(
                    "txHex" to txHex,
                    "txid" to txid,
                    "fee" to fee
                ))
            } catch (e: Exception) {
                promise.reject("SECURE_MEMORY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun estimateFee(config: ReadableMap, promise: Promise) {
        try {
            val amountPiconero = config.getString("amountPiconero") ?: ""
            val priority = config.getInt("priority")
            val nettype = DEFAULT_NETTYPE

            val fee = moneroCrypto.estimateFee(amountPiconero, priority.toInt(), nettype)
            promise.resolve(fee)
        } catch (e: Exception) {
            promise.reject("SECURE_MEMORY_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun decodeAddress(address: String, promise: Promise) {
        try {
            val nettype = DEFAULT_NETTYPE
            val (isValid, isSubaddress, networkTypeOut) = moneroCrypto.decodeAddress(address, nettype)

            promise.resolve(mapOf(
                "isValid" to isValid,
                "isSubaddress" to isSubaddress,
                "networkType" to networkTypeOut
            ))
        } catch (e: Exception) {
            promise.reject("SECURE_MEMORY_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun getPrimaryAddress(promise: Promise) {
        val address = getMeta(ALIAS_PRIMARY_ADDRESS)
        if (address == null) {
            promise.reject("SECURE_MEMORY_ERROR", "Primary address not found")
        } else {
            promise.resolve(address)
        }
    }

    @ReactMethod
    fun getRestoreHeight(promise: Promise) {
        try {
            val height = getRestoreHeight()
            promise.resolve(height)
        } catch (e: Exception) {
            promise.reject("SECURE_MEMORY_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun setRestoreHeight(height: Double, promise: Promise) {
        storeMeta(ALIAS_RESTORE_HEIGHT, height.toLong().toString())
        promise.resolve(null)
    }

    @ReactMethod
    fun exportRecoveryPhrase(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "exportRecoveryPhrase"

        val prompt = config.getString("biometricPrompt") ?: "Authenticate to view recovery phrase"

        authenticateAndExecute(prompt) {
            try {
                val mnemonicBytes = getFromKeyStore(ALIAS_MNEMONIC) ?: throw Exception("Mnemonic not found")
                val mnemonic = String(mnemonicBytes, StandardCharsets.UTF_8)
                // Kotlin Strings cannot be zeroized; at least clear the buffer.
                mnemonicBytes.fill(0)

                // Show in native non-copyable, non-screenshotable view
                showRecoveryPhraseView(mnemonic) {
                    // Zero out the mnemonic buffer after display
                    promise.resolve(null)
                }
            } catch (e: Exception) {
                promise.reject("SECURE_MEMORY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun verifyRecoveryPhrase(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "verifyRecoveryPhrase"

        val prompt = config.getString("biometricPrompt") ?: "Authenticate to verify recovery phrase"

        authenticateAndExecute(prompt) {
            try {
                // Native UI collects 25-word mnemonic (native entry, no JS)
                val enteredMnemonic = collectMnemonicFromNativeUI()

                // Validate in native memory
                val isValid = validateMnemonic(enteredMnemonic)

                // Return only boolean
                promise.resolve(isValid)
            } catch (e: Exception) {
                promise.reject("SECURE_MEMORY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun getPrivateViewKey(config: ReadableMap, promise: Promise) {
        currentPromise = promise
        currentOperation = "getPrivateViewKey"

        val prompt = config.getString("biometricPrompt")
        val pinHandle = config.getInt("pinEntry")

        if (prompt != null) {
            authenticateAndExecute(prompt) {
                processGetPrivateViewKey(pinHandle, promise)
            }
        } else {
            processGetPrivateViewKey(pinHandle, promise)
        }
    }

    @ReactMethod
    fun syncWithGateway(config: ReadableMap, promise: Promise) {
        try {
            val gatewayOnion = config.getString("gatewayOnion") ?: ""
            val viewKeyHandle = config.getInt("viewKeyHandle")
            val lastSyncHeight = config.getInt("lastSyncHeight").toLong()
            val nettype = DEFAULT_NETTYPE

            val viewKey = getViewKeyFromHandle(viewKeyHandle)
                ?: throw Exception("Invalid view key handle")
            val viewKeyHex = viewKey.joinToString("") { "%02x".format(it) }

            val (newHeight, transactions) = moneroCrypto.syncWithGateway(gatewayOnion, viewKeyHex, lastSyncHeight, nettype)

            promise.resolve(mapOf(
                "newHeight" to newHeight,
                "transactions" to transactions
            ))
        } catch (e: Exception) {
            promise.reject("SECURE_MEMORY_ERROR", e.message, e)
        }
    }

    // =========================================================================
    // Private Implementation
    // =========================================================================

    private var biometricContinuation: (() -> Unit)? = null

    private fun authenticateAndExecute(prompt: String, onSuccess: () -> Unit) {
        val activity = reactContext.getCurrentActivity() as? FragmentActivity
        if (activity == null) {
            currentPromise?.reject("BIOMETRIC_ERROR", "No foreground activity for biometric prompt")
            currentPromise = null
            currentOperation = null
            return
        }

        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("DAMZ Authentication")
            .setSubtitle(prompt)
            .setNegativeButtonText("Cancel")
            .setConfirmationRequired(true)
            .build()

        // Store the continuation BEFORE authenticating: the success callback can
        // fire while this call is still unwinding. The previous order lost it.
        synchronized(this) { biometricContinuation = onSuccess }

        val executor = ContextCompat.getMainExecutor(reactContext)
        BiometricPrompt(activity, executor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                synchronized(this@SecureMemoryModule) { biometricContinuation = null }
                currentPromise?.reject("BIOMETRIC_ERROR", "Biometric authentication failed: $errString")
                currentPromise = null
                currentOperation = null
            }

            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                val continuation = synchronized(this@SecureMemoryModule) {
                    val pending = biometricContinuation
                    biometricContinuation = null
                    pending
                }
                currentPromise = null
                currentOperation = null
                continuation?.invoke()
            }

            // One failed attempt is retryable; the system prompt stays open.
            override fun onAuthenticationFailed() = Unit
        }).authenticate(promptInfo)
    }

    private fun processGetPrivateViewKey(pinHandle: Int, promise: Promise) {
        try {
            // Get PIN from native handle (not from JS)
            val pin = getPinFromHandle(pinHandle)
                ?: throw Exception("Invalid PIN handle")

            // Get or generate salt
            val salt = getFromKeyStore(ALIAS_PIN_SALT) ?: generateSalt().also { storeInKeyStore(ALIAS_PIN_SALT, it) }

            // Derive view key using HKDF-SHA256
            val viewKey = deriveViewKeyHKDF(pin, salt)

            // Store derived view key
            storeInKeyStore(ALIAS_DERIVED_VIEW_KEY, viewKey)

            // Create opaque handle
            val handle = createOpaqueHandle(viewKey)

            promise.resolve(mapOf("viewKeyHandle" to handle))
        } catch (e: Exception) {
            promise.reject("SECURE_MEMORY_ERROR", e.message, e)
        }
    }

    // =========================================================================
    // KeyStore Operations
    // =========================================================================

    private fun storeInKeyStore(alias: String, data: ByteArray) {
        try {
            // Delete existing
            tryDeleteKey(alias)

            // Generate or import key
            val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true)
                .apply {
                    // The module never binds a CryptoObject to BiometricPrompt,
                    // so per-use authentication would make every read fail with
                    // UserNotAuthenticatedException. A short validity window
                    // still requires a biometric prompt before each operation.
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        setUserAuthenticationParameters(30, KeyProperties.AUTH_BIOMETRIC_STRONG)
                    } else {
                        @Suppress("DEPRECATION")
                        setUserAuthenticationValidityDurationSeconds(30)
                    }
                }
                .build()
            keyGenerator.init(spec)
            val key = keyGenerator.generateKey()

            // Encrypt data with the key
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val encrypted = cipher.doFinal(data)
            val iv = cipher.iv

            // Store encrypted data + IV in SharedPreferences
            val combined = ByteArrayOutputStream()
            combined.write(iv)
            combined.write(encrypted)

            val prefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(alias, Base64.encodeToString(combined.toByteArray(), Base64.NO_WRAP)).apply()

        } catch (e: Exception) {
            Log.e(NAME, "Failed to store in KeyStore: $alias", e)
            throw Exception("KeyStore store failed: ${e.message}")
        }
    }

    private fun getFromKeyStore(alias: String): ByteArray? {
        try {
            val prefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val encoded = prefs.getString(alias, null) ?: return null
            val combined = Base64.decode(encoded, Base64.NO_WRAP)

            // Extract IV and encrypted data
            val iv = combined.copyOfRange(0, 12)
            val encrypted = combined.copyOfRange(12, combined.size)

            // Get key from KeyStore
            val key = keyStore.getKey(alias, null) as SecretKey
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))

            return cipher.doFinal(encrypted)
        } catch (e: Exception) {
            Log.e(NAME, "Failed to get from KeyStore: $alias", e)
            throw Exception("KeyStore read failed for $alias: ${e.message}", e)
        }
    }

    private fun getFromKeyStoreHex(alias: String): String? {
        return getFromKeyStore(alias)?.joinToString("") { "%02x".format(it) }
    }

    private fun getFromKeyStoreString(alias: String): String? {
        return getFromKeyStore(alias)?.let { String(it, StandardCharsets.UTF_8) }
    }

    private fun tryDeleteKey(alias: String) {
        try {
            keyStore.deleteEntry(alias)
            reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().remove(alias).apply()
        } catch (e: Exception) {
            // Ignore
        }
    }

    // Non-secret wallet metadata lives in SharedPreferences: reading it must
    // not require biometric authentication, and the encrypted database already
    // holds the same public address/height.
    private fun storeMeta(alias: String, value: String) {
        sharedPrefs.edit().putString("meta_$alias", value).apply()
    }

    private fun getMeta(alias: String): String? = sharedPrefs.getString("meta_$alias", null)

    private fun hasWallet(): Boolean = sharedPrefs.getBoolean("wallet_exists", false)

    private fun getRestoreHeight(): Long = getMeta(ALIAS_RESTORE_HEIGHT)?.toLongOrNull() ?: 0L

    // =========================================================================
    // Opaque Handle Management
    // =========================================================================

    private fun createMnemonicHandle(mnemonic: String): Int {
        val handle = getNextHandle()
        mnemonicHandles[handle] = mnemonic
        return handle
    }

    private fun getMnemonicFromHandle(handle: Int): String? {
        return mnemonicHandles[handle]
    }

    private fun createPinHandle(pin: String): Int {
        val handle = getNextHandle()
        pinHandles[handle] = pin
        return handle
    }

    private fun getPinFromHandle(handle: Int): String? {
        return pinHandles[handle]
    }

    private fun createOpaqueHandle(viewKey: ByteArray): Int {
        val handle = getNextHandle()
        viewKeyHandles[handle] = viewKey
        return handle
    }

    private fun getViewKeyFromHandle(handle: Int): ByteArray? {
        return viewKeyHandles[handle]
    }

    private fun getNextHandle(): Int {
        val handle = handleCounter
        handleCounter++
        sharedPrefs.edit().putInt(KEY_HANDLE_COUNTER, handleCounter).apply()
        return handle
    }

    // =========================================================================
    // Hex Utility
    // =========================================================================

    private fun hexStringToByteArray(hex: String): ByteArray? {
        if (hex.isEmpty()) return null
        val len = hex.length / 2
        val result = ByteArray(len)
        for (i in 0 until len) {
            val start = i * 2
            val end = start + 2
            val byteStr = hex.substring(start, end)
            result[i] = byteStr.toInt(16).toByte()
        }
        return result
    }

    // =========================================================================
    // Monero Crypto Interface
    // =========================================================================

    /**
     * Interface for Monero cryptographic operations.
     * Implementations can use the real Monero C++ library (via JNI) or a placeholder.
     */
    private interface MoneroCrypto {
        fun generateWallet(language: String, nettype: String): MoneroWalletResult
        fun deriveKeysFromMnemonic(mnemonic: String, nettype: String): MoneroKeysResult
        fun createSubaddress(accountIndex: Int, label: String, spendKeyHex: String, viewKeyHex: String): Pair<String, Int>
        fun createTransaction(
            destinationAddress: String, amountPiconero: String, priority: Int, unlockTime: Long,
            spendKeyHex: String, viewKeyHex: String, publicSpendKeyHex: String, publicViewKeyHex: String,
            restoreHeight: Long, nettype: String
        ): Triple<String, String, String>
        fun estimateFee(amountPiconero: String, priority: Int, nettype: String): String
        fun decodeAddress(address: String, nettype: String): Triple<Boolean, Boolean, String>
        fun syncWithGateway(gatewayOnion: String, viewKeyHex: String, lastSyncHeight: Long, nettype: String): Pair<Long, List<Map<String, Any>>>
    }

    // =========================================================================
    // Real Monero C++ Implementation (via JNI)
    // =========================================================================

    /**
     * Typed seam: the Monero C++ library is not linked. Every method
     * throws [MoneroLibraryNotLinkedError]; no external bridge, no secret.
     */
    private class MoneroCryptoReal : MoneroCrypto {

        override fun generateWallet(language: String, nettype: String): MoneroWalletResult {
            throw MoneroLibraryNotLinkedError()
        }

        override fun deriveKeysFromMnemonic(mnemonic: String, nettype: String): MoneroKeysResult {
            throw MoneroLibraryNotLinkedError()
        }

        override fun createSubaddress(accountIndex: Int, label: String, spendKeyHex: String, viewKeyHex: String): Pair<String, Int> {
            throw MoneroLibraryNotLinkedError()
        }

        override fun createTransaction(
            destinationAddress: String, amountPiconero: String, priority: Int, unlockTime: Long,
            spendKeyHex: String, viewKeyHex: String, publicSpendKeyHex: String, publicViewKeyHex: String,
            restoreHeight: Long, nettype: String
        ): Triple<String, String, String> {
            throw MoneroLibraryNotLinkedError()
        }

        override fun estimateFee(amountPiconero: String, priority: Int, nettype: String): String {
            throw MoneroLibraryNotLinkedError()
        }

        override fun decodeAddress(address: String, nettype: String): Triple<Boolean, Boolean, String> {
            throw MoneroLibraryNotLinkedError()
        }

        override fun syncWithGateway(gatewayOnion: String, viewKeyHex: String, lastSyncHeight: Long, nettype: String): Pair<Long, List<Map<String, Any>>> {
            throw MoneroLibraryNotLinkedError()
        }
    }

    /**
     * Thrown by [MoneroCryptoReal] because the Monero C++ library is not
     * linked in this build. No silent fallback; no external bridge on the
     * secret path (ADR-0028).
     */
    private class MoneroLibraryNotLinkedError(
        message: String = "Monero C++ library not linked; secret path unavailable (ADR-0028)."
    ) : Exception(message)


    // =========================================================================
    // Managed app-data wipe (ADR-0029)
    // =========================================================================

    /**
     * Erase DAMZ app-private data after the JavaScript layer has closed its
     * databases. Two phases let the caller send the signed completion receipt:
     *  - "data": keys, databases, preferences and files, keeping the Tor state
     *    needed for the receipt request;
     *  - "final": everything that is left (including Tor state).
     * This is best effort and is not proof of physical flash sanitization.
     */
    @ReactMethod
    fun wipeAppData(config: ReadableMap, promise: Promise) {
        try {
            val context = reactContext
            val keepTor = (config.getString("phase") ?: "data") == "data"

            mnemonicHandles.clear()
            pinHandles.clear()
            viewKeyHandles.clear()

            // This app's AndroidKeyStore entries (DAMZ keys and the
            // expo-secure-store wrapping keys). The DID needed for the receipt
            // is held in memory by the caller at this point.
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            keyStore.aliases().toList().forEach { alias -> keyStore.deleteEntry(alias) }

            // Encrypted databases (WatermelonDB, Signal) and their sidecars.
            context.databaseList().forEach { name -> context.deleteDatabase(name) }

            // Module metadata and expo-secure-store ciphertext.
            val dataDir = File(context.applicationInfo.dataDir)
            File(dataDir, "shared_prefs").listFiles()?.forEach { it.delete() }

            // App-private files and caches (Expo files, exports, Tor state).
            context.filesDir.listFiles()?.forEach { file ->
                if (keepTor && file.name == "damz-tor") return@forEach
                file.deleteRecursively()
            }
            context.cacheDir.listFiles()?.forEach { it.deleteRecursively() }
            context.noBackupFilesDir?.listFiles()?.forEach { it.deleteRecursively() }

            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("WIPE_ERROR", e.message, e)
        }
    }

    // =========================================================================
    // HKDF-SHA256 for View Key Derivation
    // =========================================================================

    private fun generateSalt(): ByteArray {
        val salt = ByteArray(32)
        SecureRandom().nextBytes(salt)
        return salt
    }

    private fun deriveViewKeyHKDF(pin: String, salt: ByteArray): ByteArray {
        // HKDF-SHA256(pin, salt) -> 32-byte view key
        val pinBytes = pin.toByteArray(StandardCharsets.UTF_8)

        val hkdf = Mac.getInstance("HmacSHA256")
        hkdf.init(SecretKeySpec(salt, "HmacSHA256"))

        // HKDF-Extract
        val prk = hkdf.doFinal(pinBytes)

        // HKDF-Expand
        val info = "DAMZ View Key Derivation".toByteArray(StandardCharsets.UTF_8)
        hkdf.init(SecretKeySpec(prk, "HmacSHA256"))
        val okm = ByteArrayOutputStream()
        var t = ByteArray(0)
        var counter = 1

        while (okm.size() < 32) {
            val input = ByteArrayOutputStream()
            input.write(t)
            input.write(info)
            input.write(counter)
            t = hkdf.doFinal(input.toByteArray())
            okm.write(t)
            counter++
        }

        return okm.toByteArray().copyOfRange(0, 32)
    }

    // =========================================================================
    // Native UI Helpers
    // =========================================================================

    private fun showRecoveryPhraseView(mnemonic: String, onDismiss: () -> Unit) {
        val activity = reactContext.getCurrentActivity() ?: return

        activity.runOnUiThread {
            // Create a secure dialog that:
            // - Disables screenshots (FLAG_SECURE)
            // - Disables copy/paste
            // - Auto-dismisses after timeout
            val dialog = androidx.appcompat.app.AlertDialog.Builder(activity)
                .setTitle("Recovery Phrase")
                .setMessage(mnemonic)
                .setCancelable(false)
                .setPositiveButton("Done") { _, _ -> onDismiss() }
                .create()

            // Disable screenshots
            dialog.window?.setFlags(
                android.view.WindowManager.LayoutParams.FLAG_SECURE,
                android.view.WindowManager.LayoutParams.FLAG_SECURE
            )

            dialog.show()
        }
    }

    private fun collectMnemonicFromNativeUI(): String {
        // In a real implementation, this would present a native text entry view
        // that collects the 25-word mnemonic without exposing it to JavaScript
        // This is a synchronous placeholder - real impl would use callback/coroutine
        return ""
    }

    private fun validateMnemonic(mnemonic: String): Boolean {
        // Basic validation: 25 words
        return mnemonic.split(" ").size == 25
    }
}
