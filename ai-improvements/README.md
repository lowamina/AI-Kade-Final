# AI Kade — AI Improvements

## Overview

Proposed improvements to the existing JavaScript AI
implementation for Google AI Studio.

## Modified Files

- prompts.js: Improved system instructions, product
  identification, voice and invoice interpretation.
- quick.js: Improved command recognition, decimal
  handling, stock validation and ambiguity detection.
- words.js: Expanded Sinhala, Singlish, Tamil and
  Tanglish vocabulary.

## Test Results

- Command recognition: 33/33 passed.
- Vocabulary validation: 21/21 passed.
- Total JavaScript tests: 54/54 passed.

Run tests from the repository root:

    node ai-improvements/test_quick_improved.cjs
    node ai-improvements/test_words_improved.cjs

## Integration

These files are proposed replacements for the
corresponding files inside functions/.

Review compatibility before integration.

## Remaining Requirements

- Preserve decimal values throughout the backend.
- Validate stock and debt balances before saving.
- Maintain conversation context.
- Support individual invoice item selection.
- Perform live Gemini and Firebase integration tests.

No API credentials are included.
Original application files remain unchanged.
