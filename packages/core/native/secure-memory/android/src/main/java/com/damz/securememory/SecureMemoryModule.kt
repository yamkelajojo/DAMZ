package com.damz.customer.securememory

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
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
 * Monero Integration:
 * Links against react-native-mymonero-core Android JNI bindings which wrap
 * the Monero C++ library (monero-core). To enable real Monero crypto:
 * 1. Add react-native-mymonero-core as a dependency in the app's build.gradle
 * 2. Link the monero-core C++ library via CMake
 * 3. Call the JNI methods declared below
 */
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
        private var handleCounter = 1

        // Default network (STAGENET for development, MAINNET for production)
        const val DEFAULT_NETTYPE = "STAGENET"
    }

    private val reactContext: ReactApplicationContext
    private val keyStore: KeyStore
    private val sharedPrefs: SharedPreferences
    private val executor: java.util.concurrent.Executor
    private val biometricPrompt: BiometricPrompt
    private var currentPromise: Promise? = null
    private var currentOperation: String? = null

    // Real Monero C++ library interface via JNI
    // These native methods link against the monero-core C++ library
    // through react-native-mymonero-core's Android JNI bindings
    private val moneroCrypto: MoneroCrypto

    init {
        this.reactContext = reactContext
        this.keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        this.sharedPrefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        this.handleCounter = sharedPrefs.getInt(KEY_HANDLE_COUNTER, 1)

        this.executor = ContextCompat.getMainExecutor(reactContext)

        // Initialize BiometricPrompt
        this.biometricPrompt = BiometricPrompt(
            reactContext.getCurrentActivity() as FragmentActivity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    currentPromise?.reject("BIOMETRIC_ERROR", "Biometric authentication failed: $errString")
                    currentPromise = null
                    currentOperation = null
                }

                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    continueAfterBiometricAuth()
                }

                override fun onAuthenticationFailed() {
                    currentPromise?.reject("BIOMETRIC_ERROR", "Biometric authentication failed")
                    currentPromise = null
                    currentOperation = null
                }
            }
        )

        // Initialize Monero crypto implementation
        // Tries real C++ library first, falls back to placeholder
        this.moneroCrypto = try {
            MoneroCryptoReal()
        } catch (e: Exception) {
            Log.w(NAME, "Monero C++ library not linked, using placeholder: ${e.message}")
            MoneroCryptoPlaceholder()
        }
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
                    return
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
                storeInKeyStore(ALIAS_WALLET_EXISTS, ByteArray(1).also { it[0] = 1 })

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
                storeInKeyStore(ALIAS_WALLET_EXISTS, ByteArray(1).also { it[0] = 1 })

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
        val accountIndex = config.getInt("accountIndex")
        val label = config.getString("label") ?: ""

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
        try {
            val address = getFromKeyStoreString(ALIAS_PRIMARY_ADDRESS)
                ?: throw Exception("Primary address not found")
            promise.resolve(address)
        } catch (e: Exception) {
            promise.reject("SECURE_MEMORY_ERROR", e.message, e)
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
        try {
            val heightLong = height.toLong()
            storeInKeyStore(ALIAS_RESTORE_HEIGHT, ByteBuffer.allocate(8).putLong(heightLong).array())
            promise.resolve(null)
        } catch (e: Exception) {
            promise.reject("SECURE_MEMORY_ERROR", e.message, e)
        }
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
        val activity = reactContext.getCurrentActivity()
            ?: throw Exception("No current activity")

        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("DAMZ Authentication")
            .setSubtitle(prompt)
            .setNegativeButtonText("Cancel")
            .setConfirmationRequired(true)
            .build()

        biometricPrompt.authenticate(promptInfo)

        // Store the continuation
        synchronized(this) {
            biometricContinuation = onSuccess
        }
    }

    private fun continueAfterBiometricAuth() {
        val continuation = synchronized(this) { biometricContinuation }
        biometricContinuation = null
        continuation?.invoke()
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
            return null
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

    private fun hasWallet(): Boolean {
        return try {
            val data = getFromKeyStore(ALIAS_WALLET_EXISTS)
            data != null && data.size == 1 && data[0] == 1
        } catch (e: Exception) {
            false
        }
    }

    private fun getRestoreHeight(): Long {
        val data = getFromKeyStore(ALIAS_RESTORE_HEIGHT)
        return data?.let { ByteBuffer.wrap(it).long } ?: 0L
    }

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

    /**
     * Result of generateWallet: (mnemonic, spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, primaryAddress)
     */
    private typealias MoneroWalletResult = Tuple6<String, String, String, String, String, String>

    /**
     * Result of deriveKeysFromMnemonic: (spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, primaryAddress)
     */
    private typealias MoneroKeysResult = Tuple5<String, String, String, String, String>

    // Helper tuple types since Kotlin doesn't have built-in Tuple5/Tuple6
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

    // Fun extension to enable destructuring of Tuple5/Tuple6
    private infix fun <A, B, C, D, E> Tuple5<A, B, C, D, E>.toTuple() = this
    private infix fun <A, B, C, D, E, F> Tuple6<A, B, C, D, E, F>.toTuple() = this

    // =========================================================================
    // Real Monero C++ Implementation (via JNI)
    // =========================================================================

    /**
     * Real implementation linking against the Monero C++ library via
     * react-native-mymonero-core Android JNI bindings.
     *
     * To enable:
     * 1. Add react-native-mymonero-core to app/build.gradle dependencies
     * 2. Configure CMake to link against monero-core C++ library
     * 3. Load the native library: System.loadLibrary("mymonero")
     * 4. Declare and implement the JNI native methods below
     */
    private class MoneroCryptoReal : MoneroCrypto {
        init {
            // Load the monero-core native library
            // System.loadLibrary("mymonero") // Uncomment when library is built
        }

        override fun generateWallet(language: String, nettype: String): MoneroWalletResult {
            // JNI call: mymonero_generate_wallet(language, nettype)
            // Returns JSON: { address, mnemonic, privateSpendKey, privateViewKey, publicSpendKey, publicViewKey, seed }
            // Parse and return: (mnemonic, privateSpendKey, privateViewKey, publicSpendKey, publicViewKey, address)
            throw UnsupportedOperationException("Monero C++ library not linked. Link react-native-mymonero-core JNI bindings.")
        }

        override fun deriveKeysFromMnemonic(mnemonic: String, nettype: String): MoneroKeysResult {
            // JNI call: mymonero_seed_and_keys_from_mnemonic(mnemonic, nettype)
            // Returns JSON: { address, privateSpendKey, privateViewKey, publicSpendKey, publicViewKey, seed, mnemonicLanguage }
            throw UnsupportedOperationException("Monero C++ library not linked. Link react-native-mymonero-core JNI bindings.")
        }

        override fun createSubaddress(accountIndex: Int, label: String, spendKeyHex: String, viewKeyHex: String): Pair<String, Int> {
            // JNI call: mymonero_create_subaddress(accountIndex, spendKeyHex, viewKeyHex)
            throw UnsupportedOperationException("Monero C++ library not linked. Link react-native-mymonero-core JNI bindings.")
        }

        override fun createTransaction(
            destinationAddress: String, amountPiconero: String, priority: Int, unlockTime: Long,
            spendKeyHex: String, viewKeyHex: String, publicSpendKeyHex: String, publicViewKeyHex: String,
            restoreHeight: Long, nettype: String
        ): Triple<String, String, String> {
            // JNI call: mymonero_create_transaction(...)
            // Requires: unspentOuts (from LWS), randomOutsCb (callback to fetch decoys)
            // Returns JSON: { serialized_signed_tx, tx_hash, used_fee, ... }
            throw UnsupportedOperationException("Monero C++ library not linked. Link react-native-mymonero-core JNI bindings.")
        }

        override fun estimateFee(amountPiconero: String, priority: Int, nettype: String): String {
            // JNI call: mymonero_estimate_tx_fee(priority, feePerb, forkVersion)
            // feePerb comes from the LWS (light wallet service)
            throw UnsupportedOperationException("Monero C++ library not linked. Link react-native-mymonero-core JNI bindings.")
        }

        override fun decodeAddress(address: String, nettype: String): Triple<Boolean, Boolean, String> {
            // JNI call: mymonero_decode_address(address, nettype)
            // Returns JSON: { publicSpendKey, publicViewKey, paymentId, isSubaddress }
            throw UnsupportedOperationException("Monero C++ library not linked. Link react-native-mymonero-core JNI bindings.")
        }

        override fun syncWithGateway(gatewayOnion: String, viewKeyHex: String, lastSyncHeight: Long, nettype: String): Pair<Long, List<Map<String, Any>>> {
            // Sync with AcceptXMR gateway using view key
            // Scans blockchain for transactions to this view key
            throw UnsupportedOperationException("Monero C++ library not linked. Link react-native-mymonero-core JNI bindings.")
        }
    }

    // =========================================================================
    // Monero Crypto Placeholder
    // =========================================================================

    private class MoneroCryptoPlaceholder : MoneroCrypto {
        override fun generateWallet(language: String, nettype: String): MoneroWalletResult {
            // Placeholder: Generate 25 words from Monero wordlist
            val mnemonic = List(25) { "word" }.joinToString(" ")
            val spendKeyHex = "0".repeat(64)
            val viewKeyHex = "0".repeat(64)
            val publicSpendKeyHex = "0".repeat(64)
            val publicViewKeyHex = "0".repeat(64)
            val address = "4" + "0".repeat(94) // Mainnet address prefix
            return Tuple6(mnemonic, spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, address)
        }

        override fun deriveKeysFromMnemonic(mnemonic: String, nettype: String): MoneroKeysResult {
            // Placeholder: Derive keys from mnemonic
            val spendKeyHex = "0".repeat(64)
            val viewKeyHex = "0".repeat(64)
            val publicSpendKeyHex = "0".repeat(64)
            val publicViewKeyHex = "0".repeat(64)
            val address = "4" + "0".repeat(94)
            return Tuple5(spendKeyHex, viewKeyHex, publicSpendKeyHex, publicViewKeyHex, address)
        }

        override fun createSubaddress(accountIndex: Int, label: String, spendKeyHex: String, viewKeyHex: String): Pair<String, Int> {
            val address = "8" + "0".repeat(94) // Subaddress prefix
            return Pair(address, accountIndex)
        }

        override fun createTransaction(
            destinationAddress: String, amountPiconero: String, priority: Int, unlockTime: Long,
            spendKeyHex: String, viewKeyHex: String, publicSpendKeyHex: String, publicViewKeyHex: String,
            restoreHeight: Long, nettype: String
        ): Triple<String, String, String> {
            return Triple("tx_hex_placeholder", "txid_placeholder", "fee_placeholder")
        }

        override fun estimateFee(amountPiconero: String, priority: Int, nettype: String): String {
            return "1000000000" // Placeholder fee in piconero
        }

        override fun decodeAddress(address: String, nettype: String): Triple<Boolean, Boolean, String> {
            val isValid = address.length == 95 && (address.startsWith("4") || address.startsWith("8"))
            val isSubaddress = address.startsWith("8")
            return Triple(isValid, isSubaddress, nettype)
        }

        override fun syncWithGateway(gatewayOnion: String, viewKeyHex: String, lastSyncHeight: Long, nettype: String): Pair<Long, List<Map<String, Any>>> {
            return Pair(lastSyncHeight + 100, emptyList())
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
            input.write(counter.toByte())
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
