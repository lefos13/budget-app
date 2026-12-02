package gr.lnf.budget;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure RF-code rules, mirroring {@code src/lib/rf-code.ts}.
 *
 * A Greek DIAS bill reference is an ISO 11649 "RF" creditor reference: RF + 2 check digits + 23
 * alphanumeric characters (25 in total). Keeping the parser free of Android APIs lets the on-device
 * scanner validate a barcode or OCR result before it ever reaches the WebView, and lets JUnit cover
 * it without an emulator.
 */
public final class RfCodeParser {

    public static final int RF_CODE_LENGTH = 25;

    private static final Pattern RF_CODE_PATTERN = Pattern.compile("^RF[0-9A-Z]{23}$");
    private static final Pattern RF_CODE_IN_TEXT =
            Pattern.compile("R[\\s-]*F(?:[\\s-]*[0-9A-Z]){23}", Pattern.CASE_INSENSITIVE);

    private static final String MONEY_TOKEN =
            "\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?";

    private static final Pattern LABELLED_AMOUNT = Pattern.compile(
            "(?:ποσ[όο]|σ[ύυ]νολο|αξ[ίι]α|amount|amt|total|sum|value)\\s*[:=]?\\s*(?:€|eur)?\\s*("
                    + MONEY_TOKEN + ")",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private static final Pattern CURRENCY_BEFORE_AMOUNT = Pattern.compile(
            "(?:€|eur|euro)\\s*(" + MONEY_TOKEN + ")",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private static final Pattern AMOUNT_BEFORE_CURRENCY = Pattern.compile(
            "(" + MONEY_TOKEN + ")\\s*(?:€|eur|euro)",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** Last resort: an unlabelled amount with cents, e.g. "… 45.60" after a code. */
    private static final Pattern BARE_CENTS_AMOUNT = Pattern.compile(
            "(?<![\\d.,])(\\d{1,3}(?:[.,]\\d{3})+[.,]\\d{2}|\\d+[.,]\\d{2})(?![\\d])");

    private RfCodeParser() {
    }

    /** Uppercase ASCII alphanumerics only; grouping, hyphens and punctuation are stripped. */
    public static String normalize(String raw) {
        if (raw == null) return "";
        return raw.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "");
    }

    /** ISO 11649: move the RFxx prefix to the end and take the numeric expansion mod 97; 1 is valid. */
    private static int mod97(String code) {
        String rearranged = code.substring(4) + code.substring(0, 4);
        int remainder = 0;
        for (int i = 0; i < rearranged.length(); i++) {
            char character = rearranged.charAt(i);
            String numeric = (character >= 'A' && character <= 'Z')
                    ? Integer.toString(character - 55)
                    : String.valueOf(character);
            for (int j = 0; j < numeric.length(); j++) {
                remainder = (remainder * 10 + (numeric.charAt(j) - '0')) % 97;
            }
        }
        return remainder;
    }

    /** True only for a 25-character ISO 11649 creditor reference with a valid mod-97 checksum. */
    public static boolean isValid(String raw) {
        String code = normalize(raw);
        if (code.length() != RF_CODE_LENGTH || !RF_CODE_PATTERN.matcher(code).matches()) return false;
        return mod97(code) == 1;
    }

    private static Double parseAmountToken(String token) {
        String cleaned = token.trim();
        int lastComma = cleaned.lastIndexOf(',');
        int lastDot = cleaned.lastIndexOf('.');
        String normalized;

        if (lastComma != -1 && lastDot != -1) {
            char decimalMark = lastComma > lastDot ? ',' : '.';
            char thousandsMark = decimalMark == ',' ? '.' : ',';
            normalized = cleaned.replace(String.valueOf(thousandsMark), "").replace(decimalMark, '.');
        } else if (lastComma == -1 && lastDot == -1) {
            normalized = cleaned;
        } else {
            char mark = lastComma != -1 ? ',' : '.';
            String[] parts = cleaned.split(Pattern.quote(String.valueOf(mark)));
            // "1.234" is a thousands separator; "87,20" is cents.
            normalized = (parts.length > 2 || (parts.length == 2 && parts[1].length() == 3))
                    ? cleaned.replace(String.valueOf(mark), "")
                    : parts[0] + "." + (parts.length > 1 ? parts[1] : "");
        }

        double value;
        try {
            value = Double.parseDouble(normalized);
        } catch (NumberFormatException error) {
            return null;
        }
        if (Double.isNaN(value) || Double.isInfinite(value) || value <= 0 || value >= 1_000_000_000d) {
            return null;
        }
        return Math.round(value * 100d) / 100d;
    }

    /** A run of spaces the same length as the matched code; avoids String.repeat (API 33). */
    private static String blankOf(int length) {
        StringBuilder blank = new StringBuilder(length);
        for (int i = 0; i < length; i++) blank.append(' ');
        return blank.toString();
    }

    private static Double findAmount(String text) {
        Pattern[] patterns = {
                LABELLED_AMOUNT,
                CURRENCY_BEFORE_AMOUNT,
                AMOUNT_BEFORE_CURRENCY,
                BARE_CENTS_AMOUNT,
        };
        for (Pattern pattern : patterns) {
            Matcher matcher = pattern.matcher(text);
            if (!matcher.find()) continue;
            Double amount = parseAmountToken(matcher.group(1));
            if (amount != null) return amount;
        }
        return null;
    }

    /**
     * Finds the first valid RF code in a barcode payload or multi-line OCR text, plus the billed
     * amount when the same text states one. The matched code is blanked before looking for money,
     * so the code's own digits are never mistaken for an amount.
     */
    public static ExtractionResult extract(String text) {
        if (text == null || text.isEmpty()) return null;

        Matcher matcher = RF_CODE_IN_TEXT.matcher(text);
        while (matcher.find()) {
            String rfCode = normalize(matcher.group());
            if (!isValid(rfCode)) continue;
            String withoutCode = text.substring(0, matcher.start())
                    + blankOf(matcher.end() - matcher.start())
                    + text.substring(matcher.end());
            return new ExtractionResult(text, rfCode, findAmount(withoutCode));
        }
        return null;
    }

    /** The raw source text, the normalized code and (optionally) the amount it stated. */
    public static final class ExtractionResult {
        public final String rawText;
        public final String rfCode;
        public final Double amount;

        public ExtractionResult(String rawText, String rfCode, Double amount) {
            this.rawText = rawText;
            this.rfCode = rfCode;
            this.amount = amount;
        }
    }
}
