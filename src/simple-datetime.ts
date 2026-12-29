import * as Utils from './utils';

const weekdayArray = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface ISimpleDate {
    year: number;
    month: number;
    day: number;
    weekday: string;
}

export interface ISimpleDateTime extends ISimpleDate {
    hours: number;
    minutes: number;
}

export function buildDateTimeString(datetime: ISimpleDateTime): string {
    const { year, month, day, hours, minutes, weekday } = datetime;

    let dateString = `${year}-${month}-${day}`;
    let timeString = `${hours}:${minutes}`;
    if (Utils.getLeftZero()) {
        dateString = padDate(dateString);
        timeString = padTime(timeString);
    }
    if (weekday) {
        dateString = `${dateString} ${weekday}`;
    }


    return `[${dateString} ${timeString}]`;
}

function padDate(str: string): string {
    const regex = /-(\d)(-|$)/;
    while (regex.exec(str) !== null) {
        str = str.replace(regex, '-0$1$2');
    }
    return str;
}

function padTime(str: string): string {
    const regex = /(^|:)(\d)(:|$)/;
    while (regex.exec(str) !== null) {
        str = str.replace(regex, '$10$2$3');
    }
    return str;
}

export function dateToSimpleDate(dateObject: Date): ISimpleDate {
    const year = dateObject.getFullYear();
    const month = dateObject.getMonth() + 1; // Why, Javascript, why!?
    const day = dateObject.getDate();

    const weekday = weekdayArray[dateObject.getDay()];

    return {
        day,
        month,
        weekday,
        year
    };
}

export function dateToSimpleDateTime(dateObject: Date): ISimpleDateTime {
    const simpleDateTime = dateToSimpleDate(dateObject) as ISimpleDateTime;
    simpleDateTime.hours = dateObject.getHours();
    simpleDateTime.minutes = dateObject.getMinutes();

    return simpleDateTime;
}

export function currentDateTime(): ISimpleDateTime {
    return dateToSimpleDateTime(new Date());
}

export function getClockTotal(line) {
    const regex = /\d{1,2}:\d{1,2}/g;
    const match = line.match(regex);

    if (match.length < 2) { return ''; }

    const clockIn = new Date(`2017-01-01 ${match[0]}`);
    const clockOut = new Date(`2017-01-01 ${match[1]}`);
    const clock = clockOut.getTime() - clockIn.getTime();
    const hours = Math.floor(clock / (60 * 60 * 1000));
    const minutes = clock / (60 * 1000) - (60 * hours);

    let clockString = `${hours}:${minutes}`;
    if (Utils.getLeftZero()) {
        clockString = padTime(clockString);
    }

    return clockString;
}