package gr.lnf.budget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Mirrors {@code scripts/test-rf-code.ts}: the same ISO 11649 vectors and extraction cases the
 * TypeScript domain suite covers, so the on-device validator cannot drift from the web one.
 */
public class RfCodeParserTest {

    private static final String VALID = "RF09539007547034123456789";
    private static final String VALID_LETTERS = "RF71ABC123456789012345678";
    private static final String VALID_OTHER = "RF40123456789012345678901";

    @Test
    public void normalizesGroupedAndUnformattedCodes() {
        assertEquals(VALID, RfCodeParser.normalize("  rf09 5390 0754 7034 1234 56789 "));
        assertEquals(VALID, RfCodeParser.normalize("RF09-5390-0754-7034-1234-56789"));
        assertEquals(VALID, RfCodeParser.normalize("RF09\t5390\n0754 7034 1234 56789"));
        assertEquals("", RfCodeParser.normalize(""));
        assertEquals("", RfCodeParser.normalize(null));
    }

    @Test
    public void acceptsOnlyValidMod97Codes() {
        assertTrue(RfCodeParser.isValid(VALID));
        assertTrue(RfCodeParser.isValid("rf09 5390 0754 7034 1234 56789"));
        assertTrue(RfCodeParser.isValid(VALID_LETTERS));
        assertTrue(RfCodeParser.isValid(VALID_OTHER));

        assertFalse("a wrong check digit is refused",
                RfCodeParser.isValid(VALID.substring(0, VALID.length() - 1) + "8"));
        assertFalse("24 characters is too short", RfCodeParser.isValid("RF0053900754703412345678"));
        assertFalse("26 characters is too long", RfCodeParser.isValid(VALID + "9"));
        assertFalse("must start with RF", RfCodeParser.isValid("DE09539007547034123456789"));
        assertFalse(RfCodeParser.isValid(""));
    }

    @Test
    public void extractsBarcodePayloadsWithAmounts() {
        RfCodeParser.ExtractionResult plain = RfCodeParser.extract("RF09539007547034123456789");
        assertNotNull(plain);
        assertEquals(VALID, plain.rfCode);
        assertNull(plain.amount);

        RfCodeParser.ExtractionResult semicolon =
                RfCodeParser.extract("RF09 5390 0754 7034 1234 56789;45.60");
        assertNotNull(semicolon);
        assertEquals(VALID, semicolon.rfCode);
        assertEquals(45.60d, semicolon.amount, 0.001);

        RfCodeParser.ExtractionResult url = RfCodeParser.extract(
                "https://dias.example/pay?rf=RF09539007547034123456789&amount=42.50");
        assertNotNull(url);
        assertEquals(42.50d, url.amount, 0.001);

        RfCodeParser.ExtractionResult dias =
                RfCodeParser.extract("DIAS|RF09539007547034123456789|AMOUNT:1.234,56");
        assertNotNull(dias);
        assertEquals(1234.56d, dias.amount, 0.001);

        RfCodeParser.ExtractionResult currency =
                RfCodeParser.extract("rf09539007547034123456789 EUR 12,34");
        assertNotNull(currency);
        assertEquals(12.34d, currency.amount, 0.001);
    }

    @Test
    public void extractsMultiLineOcrTextWithEuropeanDecimals() {
        String ocr = String.join("\n",
                "ΔΗΜΟΣΙΑ ΕΠΙΧΕΙΡΗΣΗ ΗΛΕΚΤΡΙΣΜΟΥ",
                "Αριθμός παροχής: 123456789",
                "Κωδικός RF: RF09 5390 0754 7034 1234 56789",
                "Ποσό πληρωμής: 87,20 €",
                "Λήξη: 05/11/2026");
        RfCodeParser.ExtractionResult result = RfCodeParser.extract(ocr);
        assertNotNull(result);
        assertEquals(VALID, result.rfCode);
        assertEquals(87.20d, result.amount, 0.001);
    }

    @Test
    public void extractsWrappedCodesAndIgnoresCodeDigitsForAmounts() {
        String wrapped = String.join("\n",
                "Κωδικός RF:",
                "RF71 ABC1 2345",
                "6789 0123 4567 8",
                "Σύνολο 1.234,56");
        RfCodeParser.ExtractionResult result = RfCodeParser.extract(wrapped);
        assertNotNull(result);
        assertEquals(VALID_LETTERS, result.rfCode);
        assertEquals(1234.56d, result.amount, 0.001);

        // The code ends in 6789; the only money-looking digits are inside it, so no amount is found.
        RfCodeParser.ExtractionResult noAmount =
                RfCodeParser.extract("ΔΕΗ\nRF09539007547034123456789\nΛήξη 05/11/2026");
        assertNotNull(noAmount);
        assertEquals(VALID, noAmount.rfCode);
        assertNull(noAmount.amount);
    }

    @Test
    public void rejectsInvalidOrAbsentCodes() {
        assertNull(RfCodeParser.extract(""));
        assertNull(RfCodeParser.extract("Δεν υπάρχει κωδικός εδώ"));
        assertNull("an invalid checksum is not extracted",
                RfCodeParser.extract("RF09539007547034123456788"));
        assertNull("an amount alone is not a payment reference",
                RfCodeParser.extract("Ποσό 87,20 €"));
    }
}
