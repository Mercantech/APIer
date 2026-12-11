(() => {
  const values = {
    motor: ["Største motoreffekt", "KoeretoejMotorStoersteEffekt", "kW"],
    seats: ["Mindste antal siddepladser", "KoeretoejOplysningSiddepladserMinimum", "pladser"],
    weight: ["Tilladt totalvægt", "KoeretoejOplysningTotalVaegt", "kg"]
  };
  const points = document.querySelectorAll(".register-point");
  const title = document.getElementById("annotation-title");
  const field = document.getElementById("annotation-field");
  const unit = document.getElementById("annotation-unit");
  for (const point of points) {
    point.addEventListener("click", () => {
      const value = values[point.dataset.field];
      for (const button of points) button.setAttribute("aria-pressed", String(button === point));
      title.textContent = value[0];
      field.textContent = value[1];
      unit.textContent = value[2];
    });
  }
})();
