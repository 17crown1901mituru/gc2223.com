package com.example

import com.example.data.InboxAddressValidator
import com.example.data.MailInbox
import com.example.security.AppPasswordHasher
import com.example.terminal.TerminalCommandParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PersonalAdminWorkspaceUnitTest {

    @Test
    fun appPasswordHasher_enforcesLengthAndVerifiesPbkdf2Hash() {
        assertNotNull(AppPasswordHasher.validateNewPassword("12345", "12345"))
        assertNotNull(AppPasswordHasher.validateNewPassword("secret99", "secret88"))
        assertNull(AppPasswordHasher.validateNewPassword("mitsuru2026", "mitsuru2026"))

        val salted = AppPasswordHasher.hashPassword("mitsuru2026")
        assertTrue(AppPasswordHasher.verifyPassword("mitsuru2026", salted.saltHex, salted.hashHex))
        assertFalse(AppPasswordHasher.verifyPassword("wrong-pass", salted.saltHex, salted.hashHex))
    }

    @Test
    fun inboxAddressValidator_managesManualInboxesWithoutDuplicates() {
        val initial = listOf(
            MailInbox("MITSURU-DENKI@gc2223.com", "満電気工事", isPinned = true),
            MailInbox("dev@gc2223.com", "開発者登録", isPinned = true)
        )

        val added = InboxAddressValidator.addInboxWithoutDuplicates(initial, "billing@gc2223.com", "経理")
        assertTrue(added.isSuccess)
        assertEquals(3, added.getOrThrow().size)

        val duplicate = InboxAddressValidator.addInboxWithoutDuplicates(initial, "mitsuru-denki@gc2223.com")
        assertTrue(duplicate.isFailure)

        val invalid = InboxAddressValidator.addInboxWithoutDuplicates(initial, "not-an-email")
        assertTrue(invalid.isFailure)

        val afterRemove = InboxAddressValidator.removeInbox(added.getOrThrow(), "billing@gc2223.com")
        assertEquals(2, afterRemove.size)
    }

    @Test
    fun terminalCommandParser_handlesQuotesAndFlags() {
        val tokens = TerminalCommandParser.tokenize("""ag llm "見積メールの返信文面を作成して" --fast""")
        assertEquals(listOf("ag", "llm", "見積メールの返信文面を作成して", "--fast"), tokens)

        val emptyTokens = TerminalCommandParser.tokenize("   ")
        assertTrue(emptyTokens.isEmpty())
    }
}
