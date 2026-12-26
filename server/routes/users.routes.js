const { register, login, getMe } = require("../controllers/auth.controller");
const express = require("express");
const { authenticate } = require("../middlewares/auth.middleware");

const usersRouter = express.Router();

usersRouter.post("/register", register);
usersRouter.post("/login", login);
usersRouter.get("/me", authenticate, getMe);

module.exports = usersRouter;
