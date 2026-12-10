"""YieldLab: Flask server for the Bond Yield to Maturity calculator."""
from flask import Flask, jsonify, render_template, request
from werkzeug.exceptions import HTTPException

from calculations import BondInputError, solve_ytm

app = Flask(__name__)


@app.get("/")
def index():
    return render_template("index.html")


@app.post("/api/calculate")
def calculate():
    data = request.get_json(silent=True)
    if data is None:
        return _error(400, "Request body must be valid JSON.")
    try:
        return jsonify(solve_ytm(data))
    except BondInputError as exc:
        return _error(400, str(exc), exc.field)


@app.errorhandler(HTTPException)
def http_error(exc):
    if request.path.startswith("/api/"):
        return _error(exc.code, exc.description)
    return exc


@app.errorhandler(Exception)
def server_error(exc):
    app.logger.exception(exc)
    return _error(500, "Internal error while calculating. Please check your inputs and try again.")


def _error(status, message, field=None):
    return jsonify(error={"status": status, "message": message, "field": field}), status


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)
