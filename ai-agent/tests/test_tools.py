
import unittest
from unittest.mock import patch

from mock_backend import MockBackend

from ai_kade.tools import (
    get_product_price,
    get_product_stock,
    add_product,
    update_stock,
    set_price,
    add_naya,
    record_repayment,
    get_customer_debt
)

from ai_kade.security import (
    owner_session,
    confirmed_operation
)


class TestAIKadeTools(unittest.TestCase):

    def setUp(self):

        # Fresh simulated database for every test
        self.backend = MockBackend()

        # Temporarily substitute the real backend
        self.patcher = patch(
            "ai_kade.backend.dispatch",
            side_effect=self.backend.execute
        )

        self.patcher.start()
        self.addCleanup(self.patcher.stop)

        # Bind simulated owner context
        self.enterContext(
            owner_session("OWN-001", "SHOP-001")
        )

    def approved_call(self, function, **data):

        with confirmed_operation(
            function.__name__, data
        ):
            return function(**data)

    # Test 1: Retrieve selling price
    def test_get_product_price(self):

        result = get_product_price("Eggs")

        self.assertTrue(result["success"])
        self.assertEqual(result["selling_price"], 50)

    # Test 2: Retrieve stock
    def test_get_product_stock(self):

        result = get_product_stock("Sugar")

        self.assertTrue(result["success"])
        self.assertEqual(result["quantity"], 15)

    # Test 3: Register new product
    def test_add_product(self):

        result = self.approved_call(
            add_product,
            product_name="Mango Juice 200ml",
            initial_quantity=24,
            unit="bottle"
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["quantity"], 24)
        self.assertIsNone(result["selling_price"])

    # Test 4: Add stock
    def test_add_stock(self):

        result = self.approved_call(
            update_stock,
            product_name="Eggs",
            operation="ADD_STOCK",
            quantity=20,
            unit="piece"
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["quantity"], 50)

    # Test 5: Deduct stock
    def test_deduct_stock(self):

        result = self.approved_call(
            update_stock,
            product_name="Sugar",
            operation="DEDUCT_STOCK",
            quantity=5,
            unit="kg"
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["quantity"], 10)

    # Test 6: Set stock to zero
    def test_set_stock(self):

        result = self.approved_call(
            update_stock,
            product_name="Bread",
            operation="SET_STOCK",
            quantity=0,
            unit="loaf"
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["quantity"], 0)

    # Test 7: Update selling price
    def test_set_price(self):

        result = self.approved_call(
            set_price,
            product_name="Sugar",
            new_selling_price=350,
            unit="kg"
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["selling_price"], 350)
        self.assertEqual(result["quantity"], 15)

    # Test 8: Add debt
    def test_add_naya(self):

        result = self.approved_call(
            add_naya,
            customer_name="Sunil Perera",
            amount=500
        )

        self.assertTrue(result["success"])
        self.assertEqual(
            result["outstanding_debt"], 2500
        )

    # Test 9: Record repayment
    def test_record_repayment(self):

        result = self.approved_call(
            record_repayment,
            customer_name="Sunil Perera",
            amount=750
        )

        self.assertTrue(result["success"])
        self.assertEqual(
            result["outstanding_debt"], 1250
        )

    # Test 10: Retrieve customer debt
    def test_get_customer_debt(self):

        result = get_customer_debt("Sunil Perera")

        self.assertTrue(result["success"])
        self.assertEqual(
            result["outstanding_debt"], 2000
        )

    # Test 11: Reject duplicate product
    def test_duplicate_product(self):

        result = self.approved_call(
            add_product,
            product_name="Eggs",
            initial_quantity=20,
            unit="piece"
        )

        self.assertEqual(
            result["error_code"], "DUPLICATE_PRODUCT"
        )

    # Test 12: Reject excessive stock deduction
    def test_insufficient_stock(self):

        result = self.approved_call(
            update_stock,
            product_name="Sugar",
            operation="DEDUCT_STOCK",
            quantity=100,
            unit="kg"
        )

        self.assertEqual(
            result["error_code"], "INSUFFICIENT_STOCK"
        )

        self.assertEqual(
            get_product_stock("Sugar")["quantity"], 15
        )

    # Test 13: Reject excessive repayment
    def test_excessive_repayment(self):

        result = self.approved_call(
            record_repayment,
            customer_name="Sunil Perera",
            amount=3000
        )

        self.assertEqual(
            result["error_code"], "EXCESSIVE_REPAYMENT"
        )

        self.assertEqual(
            get_customer_debt("Sunil Perera")
            ["outstanding_debt"], 2000
        )

    # Test 14: Block unconfirmed modification
    def test_missing_confirmation(self):

        result = update_stock(
            "Eggs", "ADD_STOCK", 20, "piece"
        )

        self.assertEqual(
            result["error_code"], "CONFIRMATION_REQUIRED"
        )

    # Test 15: Block unauthorized shop
    def test_shop_isolation(self):

        with owner_session("OWN-002", "SHOP-002"):
            result = get_product_stock("Eggs")

        self.assertEqual(
            result["error_code"], "ACCESS_DENIED"
        )


if __name__ == "__main__":
    unittest.main()
