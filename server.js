const express = require("express");
const mongoose = require("mongoose");
const session = require("express-session");
const bodyParser = require("body-parser");
const bcrypt = require("bcrypt");
const nodemailer = require("nodemailer");
const path = require("path");
const flash = require("connect-flash");
const User = require("./models/User");
const Product = require("./models/Product");
const Cart = require("./models/Cart");
const { generateOTP, transporter } = require("./utils/otpUtil");
const { isAuthenticated, isAdmin } = require("./middleware/authMiddleware");

const app = express();
const PORT = 3000;

mongoose.connect("mongodb://127.0.0.1:27017/ecomm", {
  useNewUrlParser: true,
  useUnifiedTopology: true,
}).then(() => {
  console.log("MongoDB connected");
}).catch((err) => {
  console.error("MongoDB connection error:", err);
});

app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static("public"));
app.use(session({
  secret: "ecomm_secret_key",
  resave: false,
  saveUninitialized: false,
}));
app.use(flash());

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use((req, res, next) => {
  res.locals.flash = req.flash("flash");
  res.locals.error = req.flash("error");
  res.locals.session = req.session;
  next();
});

// Routes

app.get("/", (req, res) => {
  res.redirect("/login");
});

app.get("/signup", (req, res) => {
  res.render("signup");
});

app.post("/signup", async (req, res) => {
  const { name, email, password, role } = req.body;

  const existingUser = await User.findOne({ email });
  if (existingUser) {
    req.flash("error", "User already exists.");
    return res.redirect("/signup");
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  const otp = generateOTP();

  req.session.tempUser = { name, email, password: hashedPassword, role };
  req.session.otp = otp;

  await transporter.sendMail({
    from: "muskan.17044@gmail.com",
    to: email,
    subject: "Verify Your Email",
    text: `Your OTP is ${otp}`,
  });

  res.redirect("/verify-otp");
});

app.get("/verify-otp", (req, res) => {
  res.render("verifyOTP");
});

app.post("/verify-otp", async (req, res) => {
  const { otp } = req.body;

  if (otp !== req.session.otp) {
    req.flash("error", "Invalid OTP.");
    return res.redirect("/verify-otp");
  }

  const { name, email, password, role } = req.session.tempUser;

  const newUser = new User({ name, email, password, role });
  await newUser.save();

  req.flash("flash", "Signup successful! Please login.");
  res.redirect("/login");
});

app.get("/login", (req, res) => {
  res.render("login");
});

app.post("/login", async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email });

  if (!user || !(await bcrypt.compare(password, user.password))) {
    req.flash("error", "Invalid credentials.");
    return res.redirect("/login");
  }

  req.session.user = {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  return user.role === "admin"
    ? res.redirect("/admin?page=1")
    : res.redirect("/user");
});


app.get("/user", isAuthenticated, async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = 8;
  const skip = (page - 1) * limit;

  const total = await Product.countDocuments();
  const totalPages = Math.ceil(total / limit);

  const products = await Product.find().skip(skip).limit(limit);

  res.render("user", {
    user: req.session.user, 
    products,
    totalPages,
    currentPage: page,
    flash: req.flash("flash") || null,
  });
});


app.get("/logout", (req, res) => {
  req.session.destroy(() => {
    res.redirect("/login");
  });
});

app.get("/admin", isAdmin, async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = 8;
  const skip = (page - 1) * limit;

  const products = await Product.find().skip(skip).limit(limit);
  const total = await Product.countDocuments();
  const totalPages = Math.ceil(total / limit);

  res.render("admin", { products, currentPage: page, totalPages , message: req.flash("message") || null});
});

app.post("/add-product", isAdmin, async (req, res) => {
  const { name, price, quantity, description, image } = req.body;

  try {
    const existingProduct = await Product.findOne({ name: name.trim() });

    if (existingProduct) {
      req.flash("error", "Product already exists.");
      return res.redirect("/admin?page=1");
    }

    const newProduct = new Product({
      name: name.trim(),
      price,
      quantity,
      description,
      image,
    });

    await newProduct.save();
    req.flash("success", "Product added successfully!");
    res.redirect("/admin?page=1");
  } catch (error) {
    console.error("Error adding product:", error);
    req.flash("error", "Server error");
    res.redirect("/admin?page=1");
  }
});


app.get("/edit-product/:id", isAdmin, async (req, res) => {
  const product = await Product.findById(req.params.id);
  res.render("editProduct", { product });
});

app.post("/edit-product/:id", isAdmin, async (req, res) => {
  const { name, price, quantity, description, image } = req.body;
  await Product.findByIdAndUpdate(req.params.id, {
    name, price, quantity, description, image
  });
  req.flash("flash", "Product updated.");
  res.redirect("/admin?page=1");
});

app.get("/delete-product/:id", isAdmin, async (req, res) => {
  await Product.findByIdAndDelete(req.params.id);
  req.flash("flash", "Product deleted.");
  res.redirect("/admin?page=1");
});

app.post("/delete-product/:id", isAdmin, async (req, res) => {
  const productId = req.params.id;
  try {
    await Product.findByIdAndDelete(productId);
    res.redirect("/admin?page=1"); 
  } catch (err) {
    console.error("Error deleting product:", err);
    res.status(500).send("Server error");
  }
});

app.post("/add-to-cart/:id", isAuthenticated, async (req, res) => {
  const { id: userId } = req.session.user;
  const prodId = req.params.id;

  const prod = await Product.findById(prodId);
  if (!prod) {
    req.flash("error", "Product not found.");
    return res.redirect("/user");
  }

  try {
    let cartItem = await Cart.findOne({ userId, productId: prodId });

    if (cartItem) {
      cartItem.quantity += 1;
      await cartItem.save();
    } else {
      const newItem = new Cart({
        userId,
        productId: prodId,
        quantity: 1,
      });
      await newItem.save();
    }

    req.flash("flash", "Product added to cart.");
    res.redirect("/user");
  } catch (err) {
    console.error("Add to cart error:", err);
    req.flash("error", "Something went wrong. Please try again.");
    res.redirect("/user");
  }
});

app.get("/cart", isAuthenticated, async (req, res) => {
  const { id: userId } = req.session.user;
  const cartItems = await Cart.find({ userId }).populate("productId");
  res.render("cart", { cartItems, flash: req.flash("flash"), message: req.flash("error") });
});

app.post("/update-cart/:cartItemId", isAuthenticated, async (req, res) => {
  const { cartItemId } = req.params;
  const { quantity } = req.body;

  try {
    const cartItem = await Cart.findById(cartItemId);
    if (!cartItem) {
      req.flash("message", "Cart item not found.");
      return res.redirect("/cart");
    }

    const newQuantity = parseInt(quantity);
    if (newQuantity < 1) {
      req.flash("message", "Quantity must be at least 1.");
      return res.redirect("/cart");
    }

    cartItem.quantity = newQuantity;
    await cartItem.save();

    req.flash("flash", "Quantity updated.");
    res.redirect("/cart");
  } catch (error) {
    console.error("Error updating cart item quantity:", error);
    req.flash("message", "Error updating quantity.");
    res.redirect("/cart");
  }
});

app.get("/checkout", isAuthenticated, async (req, res) => {
  const { id: userId } = req.session.user;
  const cartItems = await Cart.find({ userId }).populate("productId");
  for (const item of cartItems) {
    const p = item.productId;
    if (p.quantity >= item.quantity) {
      p.quantity -= item.quantity;
      await p.save();
    } else {
      req.flash("error", `Insufficient stock for ${p.name}`);
      return res.redirect("/cart");
    }
  }
  await Cart.deleteMany({ userId });
  req.flash("flash", "Purchase successful!");
  res.redirect("/user");
});


app.get("/remove-from-cart/:id", isAuthenticated, async (req, res) => {
  const cartItem = await Cart.findById(req.params.id);
  if (cartItem) {
    const product = await Product.findById(cartItem.productId);
    await Cart.findByIdAndDelete(req.params.id);
  }
  res.redirect("/cart");
});

app.get("/forgot-password", (req, res) => {
  res.render("forgotPassword");
});

app.post("/forgot-password", async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email });

  if (!user) {
    req.flash("error", "User not found.");
    return res.redirect("/forgot-password");
  }

  const otp = generateOTP();
  req.session.resetOTP = otp;
  req.session.resetEmail = email;

  await transporter.sendMail({
    from: "youremail@gmail.com",
    to: email,
    subject: "Reset Your Password",
    text: `Your password reset OTP is ${otp}`,
  });

  res.redirect("/verify-reset-otp");
});

app.get("/verify-reset-otp", (req, res) => {
  res.render("verifyResetOTP");
});

app.post("/verify-reset-otp", (req, res) => {
  const { otp } = req.body;

  if (otp !== req.session.resetOTP) {
    req.flash("error", "Invalid OTP.");
    return res.redirect("/verify-reset-otp");
  }

  req.session.verifiedReset = true;
  res.redirect("/reset-password");
});

app.get("/reset-password", (req, res) => {
  if (!req.session.verifiedReset) return res.redirect("/forgot-password");
  res.render("resetPassword");
});

app.post("/reset-password", async (req, res) => {
  const { password, confirmPassword } = req.body;
  if (password !== confirmPassword) {
    req.flash("error", "Passwords do not match.");
    return res.redirect("/reset-password");
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  await User.findOneAndUpdate(
    { email: req.session.resetEmail },
    { password: hashedPassword }
  );

  req.session.resetEmail = null;
  req.session.resetOTP = null;
  req.session.verifiedReset = null;

  req.flash("flash", "Password reset successful. Please login.");
  res.redirect("/login");
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});                  