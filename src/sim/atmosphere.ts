/**
 * 國際標準大氣（ISA）模型，依 U.S. Standard Atmosphere 1976 的對流層定義（0–11 km）。
 * 11 km 以上的平流層下層採等溫近似（216.65 K）。
 */

export interface AtmosphereSample {
  /** 空氣密度（kg/m³） */
  density: number;
  /** 靜壓（Pa） */
  pressure: number;
  /** 靜溫（K） */
  temperature: number;
  /** 音速（m/s） */
  speedOfSound: number;
  /** 密度比 σ = ρ / ρ0 */
  densityRatio: number;
}

export const ISA = {
  seaLevelTemperature: 288.15,
  seaLevelPressure: 101325,
  seaLevelDensity: 1.225,
  lapseRate: 0.0065,
  tropopauseAltitude: 11000,
  gasConstant: 287.05,
  gamma: 1.4,
  gravity: 9.80665,
} as const;

const PRESSURE_EXPONENT = ISA.gravity / (ISA.lapseRate * ISA.gasConstant); // 約 5.2559
const TROPOPAUSE_TEMPERATURE = ISA.seaLevelTemperature - ISA.lapseRate * ISA.tropopauseAltitude;
const TROPOPAUSE_PRESSURE =
  ISA.seaLevelPressure * Math.pow(TROPOPAUSE_TEMPERATURE / ISA.seaLevelTemperature, PRESSURE_EXPONENT);

/**
 * 取樣指定幾何高度（m，平均海平面起算）的大氣狀態。
 * 結果寫入 `out` 以避免每步配置新物件。
 */
export function sampleAtmosphere(altitudeM: number, out: AtmosphereSample): AtmosphereSample {
  const h = Math.max(-500, altitudeM);
  let temperature: number;
  let pressure: number;
  if (h <= ISA.tropopauseAltitude) {
    temperature = ISA.seaLevelTemperature - ISA.lapseRate * h;
    pressure =
      ISA.seaLevelPressure * Math.pow(temperature / ISA.seaLevelTemperature, PRESSURE_EXPONENT);
  } else {
    temperature = TROPOPAUSE_TEMPERATURE;
    pressure =
      TROPOPAUSE_PRESSURE *
      Math.exp((-ISA.gravity * (h - ISA.tropopauseAltitude)) / (ISA.gasConstant * temperature));
  }
  const density = pressure / (ISA.gasConstant * temperature);
  out.temperature = temperature;
  out.pressure = pressure;
  out.density = density;
  out.speedOfSound = Math.sqrt(ISA.gamma * ISA.gasConstant * temperature);
  out.densityRatio = density / ISA.seaLevelDensity;
  return out;
}

export function createAtmosphereSample(): AtmosphereSample {
  return sampleAtmosphere(0, {
    density: 0,
    pressure: 0,
    temperature: 0,
    speedOfSound: 0,
    densityRatio: 0,
  });
}
