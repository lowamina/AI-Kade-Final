
from ai_kade.security import error_response


class MockBackend:
    """
    Simulated database for local testing only.
    Never use this class as a production database.
    """

    def __init__(self):

        self.products = {
            "eggs": {
                "product_id": "P001",
                "product_name": "Eggs",
                "quantity": 30,
                "unit": "piece",
                "selling_price": 50
            },
            "sugar": {
                "product_id": "P002",
                "product_name": "Sugar",
                "quantity": 15,
                "unit": "kg",
                "selling_price": 295
            },
            "bread": {
                "product_id": "P003",
                "product_name": "Bread",
                "quantity": 10,
                "unit": "loaf",
                "selling_price": 150
            }
        }

        self.customers = {
            "sunil perera": {
                "customer_id": "C001",
                "customer_name": "Sunil Perera",
                "outstanding_debt": 2000
            },
            "kamal silva": {
                "customer_id": "C002",
                "customer_name": "Kamal Silva",
                "outstanding_debt": 500
            },
            "nimal fernando": {
                "customer_id": "C003",
                "customer_name": "Nimal Fernando",
                "outstanding_debt": 0
            }
        }

        self.transactions = []
        self.next_product_id = 4

    def execute(self, owner, function_name, data):

        # Restrict access to the simulated shop
        if (
            owner is None
            or owner.owner_id != "OWN-001"
            or owner.shop_id != "SHOP-001"
        ):
            return error_response(
                "ACCESS_DENIED",
                "Access to this shop is denied."
            )

        # PRODUCT OPERATIONS
        if "product_name" in data:

            key = data["product_name"].strip().casefold()
            product = self.products.get(key)

            # Register a new product
            if function_name == "add_product":

                if product is not None:
                    return error_response(
                        "DUPLICATE_PRODUCT",
                        "This product already exists."
                    )

                product = {
                    "product_id": f"P{self.next_product_id:03d}",
                    "product_name": data["product_name"],
                    "quantity": data["initial_quantity"],
                    "unit": data["unit"],
                    "selling_price": data.get("selling_price")
                }

                self.next_product_id += 1
                self.products[key] = product

                return {"success": True, **product}

            # Existing product required
            if product is None:
                return error_response(
                    "PRODUCT_NOT_FOUND",
                    "Product does not exist."
                )

            # Retrieve selling price
            if function_name == "get_product_price":

                return {
                    "success": True,
                    "product_name": product["product_name"],
                    "selling_price": product["selling_price"],
                    "unit": product["unit"]
                }

            # Retrieve stock
            if function_name == "get_product_stock":

                return {
                    "success": True,
                    "product_name": product["product_name"],
                    "quantity": product["quantity"],
                    "unit": product["unit"],
                    "in_stock": product["quantity"] > 0
                }

            # Verify measurement unit
            if data["unit"] != product["unit"]:
                return error_response(
                    "UNIT_MISMATCH",
                    "Measurement unit does not match."
                )

            # Update stock
            if function_name == "update_stock":

                operation = data["operation"]
                quantity = data["quantity"]

                if operation == "ADD_STOCK":
                    product["quantity"] += quantity

                elif operation == "DEDUCT_STOCK":

                    if quantity > product["quantity"]:
                        return error_response(
                            "INSUFFICIENT_STOCK",
                            "Requested quantity exceeds stock."
                        )

                    product["quantity"] -= quantity

                elif operation == "SET_STOCK":
                    product["quantity"] = quantity

                return {"success": True, **product}

            # Update selling price
            if function_name == "set_price":

                product["selling_price"] = (
                    data["new_selling_price"]
                )

                return {"success": True, **product}

        # CUSTOMER DEBT OPERATIONS
        if "customer_name" in data:

            key = data["customer_name"].strip().casefold()
            customer = self.customers.get(key)

            if customer is None:
                return error_response(
                    "CUSTOMER_NOT_FOUND",
                    "Customer does not exist."
                )

            if "customer_id" in data:

                if data["customer_id"] != customer["customer_id"]:
                    return error_response(
                        "CUSTOMER_ID_MISMATCH",
                        "Customer ID does not match."
                    )

            # Retrieve debt
            if function_name == "get_customer_debt":
                return {"success": True, **customer}

            # Add debt
            if function_name == "add_naya":

                customer["outstanding_debt"] += data["amount"]

            # Record repayment
            elif function_name == "record_repayment":

                if data["amount"] > customer["outstanding_debt"]:
                    return error_response(
                        "EXCESSIVE_REPAYMENT",
                        "Repayment exceeds outstanding debt."
                    )

                customer["outstanding_debt"] -= data["amount"]

            else:
                return error_response(
                    "UNSUPPORTED_OPERATION",
                    "Operation is not supported."
                )

            # Preserve simulated financial history
            self.transactions.append({
                "customer_id": customer["customer_id"],
                "operation": function_name,
                "amount": data["amount"],
                "description": data.get("description")
            })

            return {"success": True, **customer}

        return error_response(
            "UNSUPPORTED_OPERATION",
            "Operation is not supported."
        )
